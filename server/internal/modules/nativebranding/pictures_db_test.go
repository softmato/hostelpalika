package nativebranding

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/config"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/ratelimit"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

// A package's pictures: only a real picture goes up, only its token takes it back, and the ones
// nobody sent are swept, while the ones a request or a client has stay.
func TestNativePictures(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativepicturetest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	var mu sync.Mutex
	stored := map[string]bool{}
	bucket := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch r.Method {
		case http.MethodPut:
			_, _ = io.Copy(io.Discard, r.Body)
			stored[r.URL.Path] = true
		case http.MethodDelete:
			delete(stored, r.URL.Path)
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer bucket.Close()
	kept := func() int { mu.Lock(); defer mu.Unlock(); return len(stored) }

	now := time.Now()
	h := &Handler{DB: db, Limiter: ratelimit.New(nil, 100, time.Minute), Secret: "test", Now: func() time.Time { return now },
		R2: storage.New(config.R2{AccessKeyID: "x", BucketPrivate: "private", BucketPublic: "public", Endpoint: bucket.URL, PublicURL: "https://files.test", SecretAccessKey: "y"})}
	router := gin.New()
	router.ContextWithFallback = true
	router.POST("/pictures", h.addPicture)
	router.DELETE("/pictures/:id", h.removePicture)

	png := append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"), make([]byte, 64)...)
	device := 0
	type picture struct {
		ID    string `json:"fileAssetId"`
		Token string `json:"claimToken"`
		URL   string `json:"url"`
	}
	add := func(mime string, body []byte, want int) (out picture) {
		t.Helper()
		var form bytes.Buffer
		w := multipart.NewWriter(&form)
		part, _ := w.CreatePart(textproto.MIMEHeader{"Content-Disposition": {`form-data; name="file"; filename="../../a.png"`}, "Content-Type": {mime}})
		_, _ = part.Write(body)
		_ = w.Close()
		req := httptest.NewRequest("POST", "/pictures", &form)
		req.Header.Set("Content-Type", w.FormDataContentType())
		if want != http.StatusTooManyRequests {
			device++ // every picture from somebody else, until the limit is what we look at
		}
		req.RemoteAddr = "10.0.0." + string(rune('0'+device%10)) + ":1"
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("add %s = %d %s, want %d", mime, res.Code, res.Body, want)
		}
		var answer struct{ Data picture }
		_ = json.Unmarshal(res.Body.Bytes(), &answer)
		return answer.Data
	}
	remove := func(id, token string, want int) bool {
		t.Helper()
		res := httptest.NewRecorder()
		req := httptest.NewRequest("DELETE", "/pictures/"+id, strings.NewReader(`{"claimToken":"`+token+`"}`))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("remove = %d %s, want %d", res.Code, res.Body, want)
		}
		return strings.Contains(res.Body.String(), `"removed":true`)
	}

	add("image/svg+xml", []byte("<svg onload=alert(1)>"), 422)
	add("image/png", []byte("<html>not a picture</html>"), 422)
	add("image/png", append(png, make([]byte, pictureMax)...), 422)
	if kept() != 0 {
		t.Fatal("something that is not a picture was stored")
	}

	first, second := add("image/png", png, 201), add("image/png", png, 201)
	if !strings.HasPrefix(first.URL, "https://files.test/native-pictures/") || !strings.HasSuffix(first.URL, ".png") || kept() != 2 {
		t.Fatalf("where it is: %+v, %d stored", first, kept())
	}
	remove(first.ID, second.Token, 404)
	remove(bson.NewObjectID().Hex(), first.Token, 404)
	if !remove(first.ID, first.Token, 200) || kept() != 1 {
		t.Fatal("its own token takes it back, from the bucket too")
	}
	if remove(first.ID, first.Token, 200) {
		t.Fatal("there was nothing left to remove")
	}

	// Sent to us, or on a client: it stays, whoever asks and however old it is.
	third, unsent := add("image/png", png, 201), add("image/png", png, 201)
	sent, _ := bson.ObjectIDFromHex(second.ID)
	live, _ := bson.ObjectIDFromHex(third.ID)
	_, _ = db.Collection(inbox).InsertOne(ctx, bson.M{"kind": "SALES", "nativePackage": bson.M{"logoAssetId": sent}})
	_, _ = db.Collection("nativebrands").InsertOne(ctx, bson.M{"brand": bson.M{"iconAssetId": live}})
	other, _ := db.Collection("fileassets").InsertOne(ctx, bson.M{"bucket": "public", "key": "public-uploads/a.png", "createdAt": now.Add(-10 * pictureWaits)})
	if remove(second.ID, second.Token, 200) || kept() != 3 {
		t.Fatal("a picture we were sent was deleted")
	}
	sweep := func() any {
		t.Helper()
		out, err := h.SweepPictures(ctx)
		if err != nil {
			t.Fatal(err)
		}
		v, _ := out.Get("removed")
		return v
	}
	if sweep() != 0 {
		t.Fatal("swept one somebody is still building with")
	}
	now = now.Add(pictureWaits + time.Hour)
	if sweep() != 1 || kept() != 2 {
		t.Fatalf("the unsent one goes and the others stay: %d stored", kept())
	}
	if n, _ := db.Collection("fileassets").CountDocuments(ctx, bson.M{"_id": other.InsertedID}); n != 1 {
		t.Fatal("swept a file that is not a package's")
	}
	if id, _ := bson.ObjectIDFromHex(unsent.ID); db.Collection("fileassets").FindOne(ctx, bson.M{"_id": id}).Err() == nil {
		t.Fatal("its row is still there")
	}

	for range 10 {
		add("image/png", png, 201)
		device--
	}
	device++
	add("image/png", png, 429)
}
