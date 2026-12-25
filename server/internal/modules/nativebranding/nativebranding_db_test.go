package nativebranding

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/hostels"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

// A client from nothing to live, off and on again, against the local compose Mongo in a
// throwaway database: what superadmin may do, and what everyone else then sees.
func TestNativeBranding(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativebrandtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		doc["_id"] = id
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return id
	}
	super, mod := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE"}), insert("users", bson.M{"role": "PLATFORM_MODERATOR", "status": "ACTIVE"})
	owner, tester := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE"}), insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	main := insert("hostels", bson.M{"name": "Wow Residency", "slug": "wow-residency", "ownerId": owner, "status": "PUBLISHED"})
	branch := insert("hostels", bson.M{"name": "Wow Two", "slug": "wow-two", "ownerId": owner, "parentHostelId": main, "status": "PUBLISHED"})
	for _, u := range []bson.ObjectID{owner, tester} {
		insert("hostelmembers", bson.M{"hostelId": main, "userId": u, "role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	}
	picture := insert("fileassets", bson.M{"bucket": "public", "key": "logo.png", "mimeType": "image/png", "ownerId": super})
	private := insert("fileassets", bson.M{"bucket": "private", "key": "id.png", "mimeType": "image/png", "ownerId": super})

	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role, hostelIDs ...string) string {
		t.Helper()
		s, err := tokens.SignAccess(auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex(), HostelIDs: hostelIDs})
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	asSuper, asMod := token(super, authz.Superadmin), token(mod, authz.PlatformModerator)
	asOwner, asTester := token(owner, authz.HostelAdmin, main.Hex()), token(tester, authz.HostelAdmin, main.Hex())

	now := time.Now().UTC()
	guards := authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)
	r2 := storage.New(config.R2{BucketPublic: "public", BucketPrivate: "private", PublicURL: "https://files.test"})
	router := gin.New()
	router.ContextWithFallback = true
	v1 := router.Group("/api/v1")
	(&Handler{DB: db, Guards: guards, Audit: audit.New(db), R2: r2, Billing: &billing.Service{DB: db, Config: platformconfig.New(db), Audit: audit.New(db)}, CronSecret: "cron", Now: func() time.Time { return now }}).Register(v1)
	hostelAdmin := &hostels.Admin{DB: db, Guards: guards, Audit: audit.New(db), R2: r2, Config: platformconfig.New(db)}

	call := func(method, path, tok, body string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s = %d %s, want %d", method, path, w.Code, w.Body, want)
		}
		var out map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if d, ok := out["data"].(map[string]any); ok {
			d["cache"] = w.Header().Get("Cache-Control")
			return d
		}
		return out
	}
	desk := "/platform/native-brands"
	one := desk + "/" + main.Hex()

	// Nobody but the superadmin.
	for _, tok := range []string{asMod, asOwner} {
		call("GET", desk, tok, "", http.StatusForbidden)
		call("POST", desk, tok, `{"hostelId":"`+main.Hex()+`","slug":"wow"}`, http.StatusForbidden)
		call("PATCH", one, tok, `{"name":"x"}`, http.StatusForbidden)
		call("POST", one+"/switch", tok, `{"on":true}`, http.StatusForbidden)
	}
	call("GET", desk, "", "", http.StatusUnauthorized)

	// Started from a branch, it belongs to the main hostel, once.
	call("POST", desk, asSuper, `{"hostelId":"`+main.Hex()+`","slug":"Wow Residency"}`, 422)
	call("POST", desk, asSuper, `{"hostelId":"`+main.Hex()+`","slug":"hostelpalika"}`, 422)
	call("POST", desk, asSuper, `{"hostelId":"`+bson.NewObjectID().Hex()+`","slug":"wow"}`, 404)
	if _, err := db.Collection(nativebrand.Collection).Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "hostelId", Value: 1}}, Options: options.Index().SetUnique(true)}); err != nil {
		t.Fatal(err)
	}
	made := call("POST", desk, asSuper, `{"hostelId":"`+branch.Hex()+`","slug":"wow"}`, 200)["brand"].(map[string]any)
	if made["hostel"].(map[string]any)["id"] != main.Hex() || made["state"] != "SETUP" || made["price"].(map[string]any)["setup"] != 35000.0 {
		t.Fatalf("made %v", made)
	}
	call("POST", desk, asSuper, `{"hostelId":"`+main.Hex()+`","slug":"wow2"}`, 409)

	// The look. White words must be readable on the colour, and the logo must be public.
	bad := call("PATCH", one, asSuper, `{"color":"#ffd400"}`, 422)
	if bad["errorCode"] != "COLOR_TOO_LIGHT" || bad["details"].(map[string]any)["nearest"] != "#8a7200" {
		t.Fatalf("light colour: %v", bad)
	}
	call("PATCH", one, asSuper, `{"color":"red"}`, 422)
	call("PATCH", one, asSuper, `{"supportEmail":"nope"}`, 422)
	call("PATCH", one, asSuper, `{"logoAssetId":"`+private.Hex()+`"}`, 422)
	call("PATCH", one, asSuper, `{"name":"Wow Residency","shortName":"Wow","color":"#7A1F2B","supportEmail":"Help@Wow.test","logoAssetId":"`+picture.Hex()+`"}`, 200)
	saved := call("PATCH", one, asSuper, `{"supportPhone":"9800000000"}`, 200)["brand"].(map[string]any)["brand"].(map[string]any)
	if saved["color"] != "#7a1f2b" || saved["supportEmail"] != "help@wow.test" || saved["logoUrl"] != "https://files.test/logo.png" || saved["supportPhone"] != "9800000000" {
		t.Fatalf("saved %v", saved)
	}

	// Its app, named by the slug, and the certificates that let it open the address's links.
	cert := strings.TrimSuffix(strings.Repeat("ab:", 32), ":")
	call("PATCH", one, asSuper, `{"android":{"certificates":["AA:BB"]}}`, 422)
	call("PATCH", one, asSuper, `{"android":{"storeUrl":"https://evil.test/app"}}`, 422)
	theirs := call("PATCH", one, asSuper, `{"android":{"certificates":["`+cert+`"],"storeUrl":"https://play.google.com/store/apps/details?id=com.softmato.wow"}}`, 200)["brand"].(map[string]any)["android"].(map[string]any)
	if theirs["package"] != "com.softmato.wow" || theirs["certificates"].([]any)[0] != strings.ToUpper(cert) {
		t.Fatalf("app %v", theirs)
	}

	// The Release button reports with the cron secret; a job run again replaces its answer.
	report := func(app string, ok bool) string {
		return `{"app":"` + app + `","kind":"UPDATE","channel":"REAL","run":7,"commit":"abc","ok":` + strconv.FormatBool(ok) + `}`
	}
	call("POST", "/cron/app-release", "", report("wow", true), http.StatusUnauthorized)
	call("POST", "/cron/app-release", "cron", `{"app":"wow","kind":"UPDATE"}`, 422)
	call("POST", "/cron/app-release", "cron", report(ourApp, true), 200)
	call("POST", "/cron/app-release", "cron", report("wow", false), 200)
	standing := func() map[string]any {
		return call("GET", desk, asSuper, "", 200)["brands"].([]any)[0].(map[string]any)["release"].(map[string]any)
	}
	if s := standing(); s["behind"] != 1.0 || s["failed"] != true || s["number"] != nil {
		t.Fatalf("failed job: %v", s)
	}
	call("POST", "/cron/app-release", "cron", report("wow", true), 200)
	if s := standing(); s["behind"] != 0.0 || s["failed"] != false || s["number"] != 7.0 {
		t.Fatalf("run again: %v", s)
	}

	put := func(set bson.M) {
		t.Helper()
		if _, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": main}, bson.M{"$set": set}); err != nil {
			t.Fatal(err)
		}
		nativebrand.For(db).Forget()
	}
	put(bson.M{"web.host": "portal.wow.test", "web.status": "ACTIVE", "testers": bson.A{tester}})
	at, app := "/public/brand?host=portal.wow.test", "/public/brand?app=com.softmato.wow"
	mail := func() string {
		if b := hostelAdmin.BrandingFor(ctx, branch.Hex()); b != nil {
			return b.Name
		}
		return ""
	}

	// Links about it, in a real mail to a branch's resident and on its papers.
	var sent string
	resend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		sent = string(b)
		_, _ = w.Write([]byte(`{"id":"1"}`))
	}))
	defer resend.Close()
	sender := email.NewSender("key", "hostelpalika.com", "", db)
	sender.URL, sender.Outbound = resend.URL, "https://hostelpalika.com"
	links := func(on context.Context, to bson.ObjectID) string {
		t.Helper()
		sender.Send(on, email.Message{To: []string{"r@wow.test"}, Subject: "Bill", HostelID: to.Hex(), Unsubscribe: sender.PreferenceLinks("r@wow.test", "NOTICES"),
			HTML: "https://hostelpalika.com/resident/payments https://hostelpalika.com/plans-pricing"})
		site := nativebrand.For(db).SiteOf(on, to, "https://hostelpalika.com")
		if !strings.Contains(sent, site+"/resident/payments https://hostelpalika.com/plans-pricing") || !strings.Contains(sent, site+"/email-preferences?") || !strings.Contains(sent, "<"+site+"/api/v1/email-preferences/") && !strings.Contains(sent, `\u003c`+site+"/api/v1/email-preferences/") {
			t.Fatalf("links to %s, mail %s", site, sent)
		}
		return strings.TrimPrefix(site, "https://")
	}
	other := insert("hostels", bson.M{"name": "Other", "slug": "other", "ownerId": owner, "status": "PUBLISHED"})

	// Setting up: as if it were not there.
	call("GET", at, asSuper, "", 404)
	call("GET", "/public/brand?host=other.test", "", "", 404)
	call("GET", "/public/brand", "", "", 404)

	// Preview: its testers only, and never kept by anything between us and them.
	put(bson.M{"stage": "PREVIEW"})
	for tok, sees := range map[string]bool{"": false, asOwner: false, asTester: true} {
		got := call("GET", at, tok, "", 200)
		if got["androidApp"].(map[string]any)["package"] != "com.softmato.wow" {
			t.Fatal("Android cannot check a tester's links:", got)
		}
		if got["state"] != "PREVIEW" || (got["brand"] != nil) != sees || got["host"] != "portal.wow.test" || got["cache"] != "private, no-store" {
			t.Fatalf("preview, sees %v: %v", sees, got)
		}
	}
	if mail() != "" {
		t.Fatal("a Preview brand reached the mail")
	}
	if links(ctx, branch) != "hostelpalika.com" {
		t.Fatal("Preview: links went to the client's address")
	}
	row, err := nativebrand.For(db).ByHost(ctx, "portal.wow.test")
	if err != nil || links(nativebrand.With(ctx, row), branch) != "portal.wow.test" {
		t.Fatal("asked for from their address, so it opens there:", err)
	}

	// Live, for a hostel with no plan at all: address, app, mail and papers.
	start, end := now.Add(-time.Hour), bs.DayEnd(now, 20)
	put(bson.M{"stage": "LIVE", "period": bson.M{"cycle": "monthly", "start": start, "end": end}})
	for _, path := range []string{at, "/public/brand?host=PORTAL.wow.test:443", app} {
		got := call("GET", path, "", "", 200)
		if got["state"] != "LIVE" || got["brand"].(map[string]any)["name"] != "Wow Residency" || got["cache"] != "public, max-age=30" {
			t.Fatalf("%s: %v", path, got)
		}
	}
	if mail() != "Wow Residency" {
		t.Fatalf("mail goes out as %q", mail())
	}
	if links(ctx, main) != "portal.wow.test" || links(ctx, branch) != "portal.wow.test" || links(ctx, other) != "hostelpalika.com" {
		t.Fatal("live: links are for the client's hostels and nobody else's")
	}
	if hostelAdmin.Letterhead(ctx, branch).Site != "https://portal.wow.test" || hostelAdmin.Letterhead(ctx, other).Site != "" {
		t.Fatal("receipts are checked at the wrong address")
	}
	if head := hostelAdmin.Letterhead(ctx, main); head.Name != "Wow Residency" || head.Accent != (pdf.RGB{R: 0x7a / 255.0, G: 0x1f / 255.0, B: 0x2b / 255.0}) || !head.Branded {
		t.Fatalf("letterhead %+v", head)
	}

	// Our switch: off at once, with a reason, and the first reason stays.
	call("POST", one+"/switch", asSuper, `{"on":false}`, 422)
	call("POST", one+"/switch", asSuper, `{"on":false,"reason":"Unpaid"}`, 200)
	off := call("POST", one+"/switch", asSuper, `{"on":false,"reason":"Again"}`, 200)["brand"].(map[string]any)
	if off["state"] != "OFF" || off["offReason"] != "Unpaid" {
		t.Fatalf("off %v", off)
	}
	// Off, their app still has to find the address that works, and only that one.
	if got := call("GET", app, asTester, "", 200); got["state"] != "OFF" || got["brand"] != nil || got["host"] != "portal.wow.test" {
		t.Fatalf("off, public: %v", got)
	}
	put(bson.M{"web.status": "PENDING"})
	if got := call("GET", app, "", "", 200); got["host"] != nil {
		t.Fatalf("an address that does not work yet: %v", got)
	}
	put(bson.M{"web.status": "ACTIVE"})
	if mail() != "" || hostelAdmin.Letterhead(ctx, main).Branded {
		t.Fatal("still branded after Off")
	}
	if links(ctx, main) != "hostelpalika.com" {
		t.Fatal("still linked after Off")
	}
	if on := call("POST", one+"/switch", asSuper, `{"on":true}`, 200)["brand"].(map[string]any); on["state"] != "LIVE" || on["offReason"] != "" {
		t.Fatalf("on again %v", on)
	}

	// Grace is the owner's business: everyone else is told it is live. Then it lapses.
	now = end.Add(time.Hour)
	if got := call("GET", at, "", "", 200); got["state"] != "LIVE" || got["brand"] == nil {
		t.Fatalf("grace, public: %v", got)
	}
	if got := call("GET", desk, asSuper, "", 200)["brands"].([]any)[0].(map[string]any); got["state"] != "GRACE" {
		t.Fatalf("grace, desk: %v", got)
	}
	now = end.AddDate(0, 0, 4)
	if got := call("GET", at, "", "", 200); got["state"] != "OFF" || got["brand"] != nil {
		t.Fatalf("lapsed, public: %v", got)
	}

	// Every change is written down, with who made it; the refused ones changed nothing.
	cur, err := db.Collection("auditlogs").Find(ctx, bson.M{"actorId": super, "hostelId": main})
	if err != nil {
		t.Fatal(err)
	}
	var log []struct {
		Action string `bson:"action"`
	}
	if err := cur.All(ctx, &log); err != nil {
		t.Fatal(err)
	}
	var actions []string
	for _, l := range log {
		actions = append(actions, strings.TrimPrefix(strings.TrimPrefix(l.Action, "NATIVE_BRAND_"), "NATIVE_"))
	}
	if got := strings.Join(actions, " "); got != "CREATED BILL_ISSUED UPDATED UPDATED UPDATED SWITCHED_OFF SWITCHED_ON" {
		t.Fatalf("audit log: %s", got)
	}
}
