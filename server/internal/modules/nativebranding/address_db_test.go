package nativebranding

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

// A client's address from nothing to working, moved and taken away, against a stand-in for
// Cloudflare that keeps a list as the real one does.
func TestAddress(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativeaddresstest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	list, down := map[string]map[string]any{}, false
	cloud := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down || r.Header.Get("Authorization") != "Bearer token" || !strings.HasPrefix(r.URL.Path, "/zones/zone/custom_hostnames") {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":10000,"message":"Authentication error"}]}`))
			return
		}
		var result any
		switch r.Method {
		case http.MethodGet:
			found := []any{}
			for host, x := range list {
				if strings.Contains(host, r.URL.Query().Get("hostname")) {
					found = append(found, x)
				}
			}
			result = found
		case http.MethodPost:
			var in struct{ Hostname string }
			_ = json.NewDecoder(r.Body).Decode(&in)
			list[in.Hostname] = map[string]any{"id": "id-" + in.Hostname, "hostname": in.Hostname, "status": "pending", "ssl": map[string]any{"status": "initializing"}}
			result = list[in.Hostname]
		case http.MethodDelete:
			id := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
			delete(list, strings.TrimPrefix(id, "id-"))
			result = map[string]any{"id": id}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "result": result})
	}))
	defer cloud.Close()

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		doc["_id"] = id
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return id
	}
	if _, err := db.Collection(nativebrand.Collection).Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "web.host", Value: 1}},
		Options: options.Index().SetUnique(true).SetPartialFilterExpression(bson.D{{Key: "web.host", Value: bson.D{{Key: "$type", Value: "string"}}}})}); err != nil {
		t.Fatal(err)
	}
	wow, other := bson.NewObjectID(), bson.NewObjectID()
	insert(nativebrand.Collection, bson.M{"hostelId": wow, "slug": "wow", "stage": "SETUP", "web": bson.M{"host": nil}})
	insert(nativebrand.Collection, bson.M{"hostelId": other, "slug": "other", "stage": "SETUP", "web": bson.M{"host": nil}})
	super, owner := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE"}), insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE"})

	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role) string {
		t.Helper()
		s, err := tokens.SignAccess(auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex()})
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	asSuper := token(super, authz.Superadmin)

	open := map[string]bool{}
	h := &Handler{DB: db, Billing: &billing.Service{DB: db, Config: platformconfig.New(db), Audit: audit.New(db)}, Guards: authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil), Audit: audit.New(db), R2: storage.New(config.R2{}), SiteURL: "https://hostelpalika.com",
		Opens: func(_ context.Context, host string) bool { return open[host] }, Now: time.Now}
	router := gin.New()
	router.ContextWithFallback = true
	h.Register(router.Group("/api/v1"))
	call := func(method string, hostel bson.ObjectID, path, tok, body string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1/platform/native-brands/"+hostel.Hex()+"/address"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s %s = %d %s, want %d", method, path, body, w.Code, w.Body, want)
		}
		var out struct {
			Data struct{ Address map[string]any }
		}
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out.Data.Address
	}
	put := func(hostel bson.ObjectID, host string, want int) map[string]any {
		t.Helper()
		return call("PUT", hostel, "", asSuper, `{"host":"`+host+`"}`, want)
	}

	call("PUT", wow, "", token(owner, authz.HostelAdmin), `{"host":"portal.wow.com"}`, 403)
	for _, bad := range []string{"wowresidency.com", "wowresidency.com.np", "com.np", "https://portal.wow.com", "portal.wow.com/x", "portal_1.wow.com", "10.0.0.1", "hostelpalika.com", "www.hostelpalika.com", "api.hostelpalika.com", "clients.hostelpalika.com", "mail.hostelpalika.com", "a.b.hostelpalika.com", "hostelpalika.softmato.com"} {
		put(wow, bad, 422)
	}
	call("PUT", wow, "", asSuper, `{}`, 422)

	// A name of our own needs no Cloudflare; anybody else's does.
	if v := put(wow, "Demo-Residency.hostelpalika.com", 200); v["host"] != "demo-residency.hostelpalika.com" || v["ready"] != false || v["problem"] == nil {
		t.Fatalf("ours %v", v)
	}
	open["demo-residency.hostelpalika.com"] = true
	if v := call("POST", wow, "/check", asSuper, "", 200); v["ready"] != true || v["problem"] != nil {
		t.Fatalf("ours, open %v", v)
	}
	put(wow, "portal.wow.com", 503)

	h.Cloudflare = NewCloudflare("zone", "token")
	h.Cloudflare.URL = cloud.URL
	v := put(wow, "portal.wow.com", 200)
	if r := v["record"].(map[string]any); r["type"] != "CNAME" || r["name"] != "portal.wow.com" || r["value"] != "clients.hostelpalika.com" || v["ready"] != false || list["portal.wow.com"] == nil {
		t.Fatalf("theirs %v, cloudflare %v", v, list)
	}
	if row, err := h.store().ByHost(ctx, "portal.wow.com"); err != nil || row == nil || row.HostelID != wow {
		t.Fatalf("known at once: %v %v", row, err)
	}
	put(other, "portal.wow.com", 409)
	if !under("portal.wowresidency.com.np") {
		t.Fatal("a name under a .com.np domain is refused")
	}

	// Live, on an address that does not answer yet: links stay on ours until it does.
	links := func(want string) {
		t.Helper()
		got := h.store().Site(ctx, wow.Hex(), h.SiteURL)
		row, err := h.withAddress(ctx, wow.Hex())
		if got != want || err != nil || (row != nil) != (want != h.SiteURL) {
			t.Fatalf("links open on %s, want %s (%v %v)", got, want, row, err)
		}
	}
	if _, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": wow}, bson.M{"$set": bson.M{"stage": "LIVE", "period.end": time.Now().Add(time.Hour)}}); err != nil {
		t.Fatal(err)
	}
	h.store().Forget()
	links(h.SiteURL)
	open["portal.wow.com"] = true
	call("POST", wow, "/check", asSuper, "", 200)
	links("https://portal.wow.com")
	open["portal.wow.com"] = false

	list["portal.wow.com"]["ssl"] = map[string]any{"status": "pending_validation", "validation_errors": []any{map[string]any{"message": "caa_error: portal.wow.com"}}}
	if v := call("POST", wow, "/check", asSuper, "", 200); v["problem"] != "caa_error: portal.wow.com" || len(list) != 1 {
		t.Fatalf("what Cloudflare says %v, list %v", v, list)
	}

	// Moved: the old one is taken out. Away: nothing is left.
	put(wow, "app.wow.com", 200)
	if list["portal.wow.com"] != nil || list["app.wow.com"] == nil {
		t.Fatalf("moved %v", list)
	}
	call("PUT", wow, "", asSuper, `{"host":null}`, 200)
	if row, err := h.store().ByHost(ctx, "app.wow.com"); len(list) != 0 || err != nil || row != nil {
		t.Fatalf("taken away: %v %v %v", list, row, err)
	}

	// Cloudflare not answering: said so, and a check finishes it later.
	down = true
	put(wow, "portal.wow.com", 502)
	down = false
	call("POST", wow, "/check", asSuper, "", 200)
	if list["portal.wow.com"] == nil {
		t.Fatal("a check finishes what failed")
	}
}
