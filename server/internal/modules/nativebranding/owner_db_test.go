package nativebranding

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/hostels"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

// The owner's own page and the superadmin's list of steps, against the local compose Mongo
// and a stand-in for R2: who may open what, what the owner may change, and the agreement.
func TestNativeOwnerDesk(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativeownertest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	var mu sync.Mutex
	files := map[string][]byte{}
	bucket := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch body, ok := files[r.URL.Path]; {
		case r.Method == http.MethodPut:
			files[r.URL.Path], _ = io.ReadAll(r.Body)
		case ok:
			_, _ = w.Write(body)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer bucket.Close()

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		doc["_id"] = id
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return id
	}
	super := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE", "name": "Us"})
	owner := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE", "name": "Sita Owner", "email": "sita@x.test", "phone": "9800000001"})
	partner := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE", "name": "Hari Partner"})
	warden := insert("users", bson.M{"role": "WARDEN", "status": "ACTIVE", "name": "Gita Warden"})
	main := insert("hostels", bson.M{"name": "Wow Residency", "slug": "wow-residency", "ownerId": owner, "status": "PUBLISHED", "location": bson.M{"area": "Baneshwor", "city": "Kathmandu"}})
	branch := insert("hostels", bson.M{"name": "Wow Two", "slug": "wow-two", "ownerId": owner, "parentHostelId": main, "status": "PUBLISHED"})
	for u, role := range map[bson.ObjectID]string{owner: "HOSTEL_ADMIN", partner: "HOSTEL_ADMIN", warden: "WARDEN"} {
		for _, h := range []bson.ObjectID{main, branch} {
			insert("hostelmembers", bson.M{"hostelId": h, "userId": u, "role": role, "status": "ACTIVE"})
		}
	}
	icon := insert("fileassets", bson.M{"bucket": "public", "key": "icon.png", "mimeType": "image/png", "ownerId": owner})

	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role, hostelIDs ...string) string {
		t.Helper()
		s, err := tokens.SignAccess(auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex(), HostelIDs: hostelIDs})
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	asSuper := token(super, authz.Superadmin)
	asOwner, asPartner, asWarden := token(owner, authz.HostelAdmin, branch.Hex()), token(partner, authz.HostelAdmin, main.Hex()), token(warden, authz.Warden, main.Hex())

	guards := authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)
	r2 := storage.New(config.R2{AccessKeyID: "x", BucketPrivate: "private", BucketPublic: "public", Endpoint: bucket.URL, PublicURL: "https://files.test", SecretAccessKey: "y"})
	cfg := platformconfig.New(db)
	router := gin.New()
	router.ContextWithFallback = true
	(&Handler{DB: db, Guards: guards, Agreements: &hostels.Admin{DB: db, Guards: guards, Audit: audit.New(db), R2: r2, Config: cfg}, Audit: audit.New(db), R2: r2,
		Billing: &billing.Service{DB: db, Config: cfg, Audit: audit.New(db)}, SiteURL: "https://hostelpalika.com", Opens: func(context.Context, string) bool { return true }, Now: time.Now}).Register(router.Group("/api/v1"))

	raw := func(method, path, tok, body string, want int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s = %d %s, want %d", method, path, w.Code, w.Body, want)
		}
		return w.Body.Bytes()
	}
	call := func(method, path, tok, body string, want int) map[string]any {
		t.Helper()
		var out map[string]any
		if err := json.Unmarshal(raw(method, path, tok, body, want), &out); err != nil {
			t.Fatal(err)
		}
		if d, ok := out["data"].(map[string]any); ok {
			return d
		}
		return out
	}
	brand := func(d map[string]any) map[string]any { return d["brand"].(map[string]any) }
	mine, one := "/hostel-admin/native-branding", "/platform/native-brands/"+main.Hex()

	// Nobody but the owner, and nobody from outside the superadmin's desk.
	for _, tok := range []string{asPartner, asWarden} {
		for _, x := range [][2]string{{"GET", ""}, {"PATCH", ""}, {"POST", "/address/check"}, {"POST", "/mail/check"}, {"GET", "/agreement"}, {"POST", "/agreement"}, {"POST", "/request"}} {
			call(x[0], mine+x[1], tok, `{}`, http.StatusForbidden)
		}
	}
	call("POST", one+"/preview", asOwner, `{"on":true}`, http.StatusForbidden)
	call("POST", one+"/testers", asOwner, `{"account":"sita@x.test"}`, http.StatusForbidden)

	// Not bought: today's prices and nothing else.
	if got := call("GET", mine, asOwner, "", 200); got["brand"] != nil || got["price"].(map[string]any)["monthly"] != 10000.0 || got["hostelName"] != "Wow Residency" {
		t.Fatalf("not bought: %v", got)
	}

	// The owner builds a package and sends it, from a branch's portal: it is the main hostel's.
	want := `{"address":"ours","color":"#FFEE00","cycle":"annual","message":"No app for now","name":"Wow Residency","parts":["webApp"]}`
	for _, bad := range []string{`"address":"mars"`, `"color":"red"`, `"cycle":"week"`, `"name":"W"`, `"parts":["free"]`} {
		key := strings.SplitN(bad, ":", 2)[0]
		var m map[string]json.RawMessage
		_ = json.Unmarshal([]byte(want), &m)
		m[strings.Trim(key, `"`)] = json.RawMessage(strings.SplitN(bad, ":", 2)[1])
		b, _ := json.Marshal(m)
		call("POST", mine+"/request", asOwner, string(b), http.StatusUnprocessableEntity)
	}
	call("POST", mine+"/request", asOwner, strings.Replace(want, "annual", "monthly", 1), http.StatusCreated)
	call("POST", mine+"/request", asOwner, want, http.StatusCreated)
	if got := call("GET", mine, asOwner, "", 200)["request"].(map[string]any); got["cycle"] != "annual" || got["address"] != "ours" || got["message"] != "No app for now" || got["sentAt"] == "" {
		t.Fatalf("what the owner sent: %v", got)
	}
	asked := call("GET", "/platform/native-brands", asSuper, "", 200)["requests"].([]any)
	if len(asked) != 1 {
		t.Fatalf("sent twice, and one waits: %v", asked)
	}
	if r := asked[0].(map[string]any); r["hostel"].(map[string]any)["id"] != main.Hex() || r["contact"].(map[string]any)["phone"] != "9800000001" || r["package"].(map[string]any)["name"] != "Wow Residency" {
		t.Fatalf("what superadmin sees: %v", r)
	}
	var row struct{ Message string }
	if err := db.Collection("feedbacks").FindOne(ctx, bson.M{"kind": "SALES"}).Decode(&row); err != nil || row.Message != "Native Branding for Wow Residency\n\nPackage: Web portal, iPhone web app\nPrice: setup NPR 15,000, then NPR 55,000 for 1 year\nAddress: a name under hostelpalika.com\n\nNo app for now" {
		t.Fatalf("in the inbox: %q %v", row.Message, err)
	}
	call("GET", mine+"/agreement", asOwner, "", http.StatusNotFound)

	// Started: with the name they asked for, a yellow that white text can be read on, and nothing left waiting.
	if b := brand(call("POST", "/platform/native-brands", asSuper, `{"hostelId":"`+main.Hex()+`","slug":"wow"}`, 200))["brand"].(map[string]any); b["name"] != "Wow Residency" || b["color"] == "#ffee00" || b["color"] == "" {
		t.Fatalf("where a new client begins: %v", b)
	}
	if got := call("GET", "/platform/native-brands", asSuper, "", 200)["requests"].([]any); len(got) != 0 {
		t.Fatalf("dealt with, and still waiting: %v", got)
	}
	if got, ok := brand(call("GET", one, asSuper, "", 200))["request"].(map[string]any); !ok || got["package"].(map[string]any)["message"] != "No app for now" || got["contact"].(map[string]any)["phone"] != "9800000001" {
		t.Fatalf("started, and what the owner wants is still there to read: %v", got)
	}
	call("PATCH", one, asSuper, `{"name":"Wow Residency","shortName":"Wow"}`, 200)

	// The owner's look: what they send counts, except what is ours.
	got := brand(call("PATCH", mine, asOwner, `{"color":"#7a1f2b","iconAssetId":"`+icon.Hex()+`","supportEmail":"hi@wow.test","name":"Free Wow","price":{"monthly":1},"checklist":["approved"],"android":{"storeUrl":"https://play.google.com/store/apps/details?id=x"}}`, 200))
	look := got["look"].(map[string]any)
	if look["color"] != "#7a1f2b" || look["iconUrl"] != "https://files.test/icon.png" || look["supportEmail"] != "hi@wow.test" || look["name"] != "Wow Residency" || got["app"].(map[string]any)["storeUrl"] != nil {
		t.Fatalf("the owner's changes: %v", got)
	}
	if got := call("GET", mine, asOwner, "", 200); got["price"].(map[string]any)["monthly"] != 10000.0 || brand(got)["offReason"] != nil || brand(got)["state"] != "SETUP" {
		t.Fatalf("the owner's page: %v", got)
	}

	// The agreement: read, signed once, by the owner's own hand, and kept as one file.
	call("PATCH", one, asSuper, `{"price":{"monthly":9000}}`, 200)
	if text := string(raw("GET", mine+"/agreement", asOwner, "", 200)); !strings.Contains(text, "Rs 9,000 for one month") || !strings.Contains(text, "Rs 35,000, paid once") || !strings.Contains(text, "Sita Owner, the owner of Wow Residency") {
		t.Fatalf("the text to sign: %s", text)
	}
	call("GET", mine+"/agreement?format=pdf", asOwner, "", http.StatusNotFound)
	read := func() string {
		return call("GET", mine+"/agreement", asOwner, "", 200)["agreement"].(map[string]any)["hash"].(string)
	}
	hash := read()
	sign := `{"agree":true,"hash":"` + hash + `","signerName":"Sita Owner","signature":"M0 0L100 100L200 50L300 150L400 20L500 180L550 90L600 200"}`
	call("POST", mine+"/agreement", asOwner, strings.Replace(sign, "true", "false", 1), http.StatusUnprocessableEntity)
	// Other prices while the owner was reading: they did not agree to those.
	call("PATCH", one, asSuper, `{"price":{"monthly":9500}}`, 200)
	call("POST", mine+"/agreement", asOwner, sign, http.StatusConflict)
	call("PATCH", one, asSuper, `{"price":{"monthly":9000}}`, 200)
	call("POST", mine+"/agreement", asOwner, sign, 200)
	call("POST", mine+"/agreement", asOwner, sign, http.StatusConflict)
	pdf := raw("GET", mine+"/agreement?format=pdf", asOwner, "", 200)
	if !bytes.HasPrefix(pdf, []byte("%PDF")) || !bytes.Equal(pdf, raw("GET", one+"/agreement?format=pdf", asSuper, "", 200)) || len(files) != 1 {
		t.Fatalf("the signed copy: %d bytes, %d files", len(pdf), len(files))
	}
	for path := range files {
		if !strings.Contains(path, "private") {
			t.Fatalf("the signed copy is at %s", path)
		}
	}
	if signed := brand(call("GET", mine, asOwner, "", 200))["agreement"].(map[string]any); signed["signerName"] != "Sita Owner" || !strings.HasPrefix(signed["refCode"].(string), "SMT/NB/") {
		t.Fatalf("signed: %v", signed)
	}

	// A new price asks for a new signature, and the copy signed before is kept.
	call("PATCH", one, asSuper, `{"price":{"monthly":9500}}`, 200)
	if b := brand(call("GET", one, asSuper, "", 200)); b["agreement"] != nil || b["oldCopy"] == nil || !bytes.Equal(pdf, raw("GET", one+"/agreement?format=pdf", asSuper, "", 200)) {
		t.Fatalf("after a new price: %v, %v", b["agreement"], b["oldCopy"])
	}
	call("POST", mine+"/agreement", asOwner, strings.Replace(sign, hash, read(), 1), 200)
	if n, err := db.Collection("nativebrands").CountDocuments(ctx, bson.M{"hostelId": main, "pastAgreements.0.refCode": bson.M{"$type": "string"}}); err != nil || n != 1 {
		t.Fatalf("the first signed copy is not kept: %d %v", n, err)
	}

	// The steps: the server sees most of them, and four are ticked by hand.
	done := func() string {
		t.Helper()
		var keys []string
		for _, s := range brand(call("GET", one, asSuper, "", 200))["steps"].([]any) {
			if s := s.(map[string]any); s["done"] == true {
				keys = append(keys, s["key"].(string))
			}
		}
		return strings.Join(keys, " ")
	}
	if got := done(); got != "agreement" {
		t.Fatalf("done after signing: %s", got)
	}
	call("PATCH", one, asSuper, `{"checklist":["live"]}`, http.StatusUnprocessableEntity)
	call("PATCH", one, asSuper, `{"checklist":["approved"],"price":{"setup":0}}`, 200)
	call("PUT", one+"/address", asSuper, `{"host":"wow.hostelpalika.com"}`, 200)
	if got := call("POST", mine+"/address/check", asOwner, "", 200)["address"].(map[string]any); got["ready"] != true || got["record"] != nil { // a name of ours needs none of theirs
		t.Fatalf("the owner's check: %v", got)
	}
	if got := done(); got != "setupHalf address approved setupRest" {
		t.Fatalf("done with no setup fee, and a price that asks for a new signature: %s", got)
	}

	// Preview is for the testers.
	call("POST", one+"/testers", asSuper, `{"account":"nobody@x.test"}`, http.StatusNotFound)
	if got := brand(call("POST", one+"/testers", asSuper, `{"account":"Sita@x.test"}`, 200))["testers"].([]any); len(got) != 1 || got[0].(map[string]any)["name"] != "Sita Owner" {
		t.Fatalf("testers: %v", got)
	}
	call("POST", one+"/preview", asSuper, `{"on":true}`, 200)
	if a, b := call("GET", "/public/brand?app=com.softmato.wow", asOwner, "", 200), call("GET", "/public/brand?app=com.softmato.wow", asPartner, "", 200); a["brand"] == nil || b["brand"] != nil || b["state"] != "PREVIEW" {
		t.Fatalf("preview: tester %v, other %v", a, b)
	}
	if got := brand(call("DELETE", one+"/testers/"+owner.Hex(), asSuper, "", 200)); got["testers"] != nil || got["state"] != "PREVIEW" {
		t.Fatalf("tester removed: %v", got)
	}
	call("POST", one+"/preview", asSuper, `{"on":false}`, 200)

	// A bill is on the owner's page with what is left of it.
	call("POST", one+"/bills", asSuper, `{"kind":"period","cycle":"monthly"}`, 200)
	bills := brand(call("GET", mine, asOwner, "", 200))["bills"].([]any)
	if len(bills) != 1 || bills[0].(map[string]any)["amountDue"] != 9500.0 || bills[0].(map[string]any)["kind"] != "NATIVE" {
		t.Fatalf("bills: %v", bills)
	}
}
