package push

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/config"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Against the compose Mongo in a throwaway db; skipped when it is down. The cases are
// client-devices.test.ts's.
func TestOneApp(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_oneapptest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()

	ana, bo := bson.NewObjectID(), bson.NewObjectID()
	wow, branch, gone, soon, other := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	brand := func(slug string, hostel bson.ObjectID, stage nativebrand.State, offAt any) bson.D {
		return bson.D{{Key: "hostelId", Value: hostel}, {Key: "slug", Value: slug}, {Key: "stage", Value: stage}, {Key: "offAt", Value: offAt},
			{Key: "period", Value: bson.D{{Key: "end", Value: time.Now().AddDate(1, 0, 0)}}}, {Key: "testers", Value: bson.A{ana}}}
	}
	if _, err := db.Collection("nativebrands").InsertMany(ctx, []any{brand("wow", wow, nativebrand.Live, nil),
		brand("gone", gone, nativebrand.Live, time.Now().Add(-time.Hour)), brand("soon", soon, nativebrand.Preview, nil)}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Collection("hostels").InsertOne(ctx, bson.D{{Key: "_id", Value: branch}, {Key: "parentHostelId", Value: wow}}); err != nil {
		t.Fatal(err)
	}
	phone := func(token, client, model string) device {
		return device{Token: token, Client: client, DeviceID: model, Platform: "ANDROID", UserID: ana}
	}
	browser := func(token, client string) device {
		return device{Token: token, Client: client, Platform: "WEB", UserID: ana}
	}
	bos := phone("bo", "", "Pixel")
	bos.UserID = bo
	both := []device{phone("ours", "", "A15"), phone("theirs", "wow", "A15")}
	theirs := both[1:]

	s := New(db, config.Push{}, Hooks{})
	for name, c := range map[string]struct {
		devices  []device
		hostel   bson.ObjectID
		category string
		want     []string
	}{
		"their hostel":              {both, wow, "NOTICE", []string{"theirs"}},
		"their branch":              {both, branch, "NOTICE", []string{"theirs"}},
		"another hostel":            {both, other, "NOTICE", []string{"ours"}},
		"no hostel":                 {both, bson.NilObjectID, "NOTICE", []string{"ours"}},
		"two phones and a person":   {[]device{phone("old", "", "A15"), phone("theirs", "wow", "Pixel"), bos}, wow, "NOTICE", []string{"old", "theirs", "bo"}},
		"a model not told":          {[]device{phone("old", "", ""), phone("theirs", "wow", "Pixel")}, wow, "NOTICE", []string{"theirs"}},
		"browsers":                  {[]device{browser("ours", ""), browser("theirs", "wow"), phone("phone", "", "A15")}, wow, "NOTICE", []string{"ours", "theirs", "phone"}},
		"browsers, other hostel":    {[]device{browser("ours", ""), browser("theirs", "wow")}, other, "NOTICE", []string{"ours"}},
		"urgent":                    {both, wow, "SOS", []string{"ours", "theirs"}},
		"urgent, other hostel":      {both, other, "SOS", []string{"ours"}},
		"only theirs, about them":   {theirs, bson.NilObjectID, "ACCOUNT", []string{"theirs"}},
		"only theirs, our news":     {theirs, bson.NilObjectID, "PLATFORM", nil},
		"only theirs, other hostel": {theirs, other, "NOTICE", nil},
		"off, alone":                {[]device{phone("theirs", "gone", "A15")}, gone, "NOTICE", []string{"theirs"}},
		"off, beside ours":          {[]device{phone("ours", "", "A15"), phone("theirs", "gone", "A15")}, gone, "NOTICE", []string{"ours"}},
		"preview, for a tester":     {[]device{phone("ours", "", "A15"), phone("theirs", "soon", "A15")}, soon, "NOTICE", []string{"theirs"}},
	} {
		p := Payload{Category: c.category}
		if !c.hostel.IsZero() {
			p.HostelID = c.hostel.Hex()
		}
		var got []string
		for _, d := range s.oneApp(ctx, c.devices, p) {
			got = append(got, d.Token)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("%s: %v rang, want %v", name, got, c.want)
		}
	}
}

// Two Expo projects never share a request, and one stray token does not silence the rest.
func TestBatchesByProject(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_batchtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()

	ana := bson.NewObjectID()
	row := func(token, of string) bson.D {
		d := bson.D{{Key: "userId", Value: ana}, {Key: "token", Value: token}, {Key: "platform", Value: "ANDROID"}, {Key: "status", Value: "ACTIVE"}, {Key: "deviceId", Value: token}}
		if of != "" {
			d = append(d, bson.E{Key: "client", Value: of})
		}
		return d
	}
	if _, err := db.Collection("devicetokens").InsertMany(ctx, []any{row("a", ""), row("theirs", "off"), row("stray", ""), row("b", "")}); err != nil {
		t.Fatal(err)
	}
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var sent []struct{ To string }
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &sent)
		line, tickets := r.Header.Get("authorization")+":", []map[string]any{}
		for _, m := range sent {
			line += " " + m.To
			tickets = append(tickets, map[string]any{"status": "ok", "id": "t-" + m.To})
		}
		asked = append(asked, line)
		if len(sent) == 3 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"errors":[{"code":"PUSH_TOO_MANY_EXPERIENCE_IDS","details":{"@ours/app":["a","b"],"@x/other":["stray"]}}]}`)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": tickets})
	}))
	defer srv.Close()

	s := New(db, config.Push{ExpoAccessToken: "ours", ExpoClientsAccessToken: "clients"}, Hooks{})
	s.Endpoint = srv.URL
	if res := s.ToUsers(ctx, []string{ana.Hex()}, Payload{Title: "x", Category: "NOTICE"}); res.Sent != 4 {
		t.Fatalf("%+v after %q", res, asked)
	}
	slices.Sort(asked)
	if want := []string{"Bearer clients: theirs", "Bearer ours: a b", "Bearer ours: a stray b", "Bearer ours: stray"}; !slices.Equal(asked, want) {
		t.Errorf("asked %q", asked)
	}
	if n, _ := db.Collection("pushtickets").CountDocuments(ctx, bson.D{{Key: "client", Value: "off"}, {Key: "ticketId", Value: "t-theirs"}}); n != 1 {
		t.Error("the ticket does not say whose app it was for")
	}
}
