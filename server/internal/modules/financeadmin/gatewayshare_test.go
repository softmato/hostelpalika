package financeadmin

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/modules/gateway"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// One owner, a main hostel on its own Fonepay and two branches: one shares it,
// follows every change to it, and stops when it is removed.
func TestBranchesShareOneFonepay(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	client, err := mongo.Connect(options.Client().ApplyURI(fixture.URI).SetServerSelectionTimeout(2 * time.Second))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.Disconnect(context.Background()) }()
	if err := client.Ping(ctx, nil); err != nil {
		t.Skip("no local Mongo:", err)
	}
	db := client.Database("hostelpalika_gatewayshare_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}

	owner, main, a, b, stranger := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	_, err = db.Collection("hostels").InsertMany(ctx, []any{bson.M{"_id": main, "name": "Sunrise", "photos": bson.A{bson.M{"kind": "ROOM", "url": "room.webp"}, bson.M{"kind": "EXTERIOR", "url": "front.webp"}}}, bson.M{"_id": a, "name": "Sunrise", "branchLabel": "Koteshwor", "parentHostelId": main},
		bson.M{"_id": b, "name": "Sunrise", "branchLabel": "Baneshwor", "parentHostelId": main}, bson.M{"_id": stranger, "name": "Other"}})
	must(err)

	refuse := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if refuse {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"accessToken":"t","expiresIn":60}`))
	}))
	defer srv.Close()
	raw := make([]byte, 32)
	_, _ = rand.Read(raw)
	pins := 0
	h := &Handler{DB: db, FinanceKey: base64.StdEncoding.EncodeToString(raw), Production: true, Fonepay: &gateway.Fonepay{HTTP: srv.Client(), BaseURL: srv.URL, Now: time.Now},
		LockPin: func(context.Context, string, string) error { pins++; return nil }}
	p := &authz.Principal{UserID: owner.Hex(), Role: authz.HostelAdmin, HostelIDs: []string{a.Hex()}, AllHostelIDs: []string{main.Hex(), a.Hex(), b.Hex()}}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPut, "/", nil).WithContext(ctx)

	setUp := func(hostel bson.ObjectID, terminal, password string) string {
		t.Helper()
		private, public, err := gateway.GenerateFonepayKey()
		must(err)
		for purpose, v := range map[string]string{"GATEWAY_SECRET": private, "GATEWAY_USERNAME": "user", "GATEWAY_PASSWORD": password} {
			must(h.putSecret(ctx, p, hostel, fonepay, purpose, v))
		}
		at := nowMS()
		must(h.writeGateway(ctx, hostel, &gatewayDoc{AccountKind: "MERCHANT", Mode: "LIVE", Provider: fonepay, MerchantCode: &terminal, PublicKey: &public, EnabledAt: &at}, p))
		return private
	}
	entry := func(hostel bson.ObjectID) *gatewayDoc {
		t.Helper()
		list, err := h.gatewayDocs(ctx, hostel)
		must(err)
		return findGateway(list, fonepay)
	}
	sees := func(p *authz.Principal, hostel bson.ObjectID) (from any, sources []ordered.Map, usedBy []string) {
		t.Helper()
		v, err := h.sharingView(ctx, p, hostel, entry(hostel))
		must(err)
		from, _ = v.Get("from")
		s, _ := v.Get("sources")
		u, _ := v.Get("usedBy")
		return from, s.([]ordered.Map), u.([]string)
	}
	key := setUp(main, "T1", "one")
	setUp(stranger, "T9", "nine")

	// Offered: the main hostel's. Never this branch, a stranger's, or anything to a warden.
	from, sources, _ := sees(p, a)
	if name, _ := sources[0].Get("name"); from != nil || len(sources) != 1 || name != "Sunrise (main)" {
		t.Fatalf("offered %v from %v", sources, from)
	}
	if cover, _ := sources[0].Get("coverUrl"); cover != "front.webp" {
		t.Fatalf("the branch's photo is %v, not its first exterior one", cover)
	}
	if _, s, _ := sees(&authz.Principal{Role: authz.Warden, AllHostelIDs: p.AllHostelIDs, HostelIDs: p.HostelIDs}, a); len(s) != 0 {
		t.Fatalf("a warden was offered %v", s)
	}
	for _, bad := range []bson.ObjectID{stranger, b, a} {
		if h.useSharedGateway(c, p, a, bad.Hex(), "1234") == nil {
			t.Fatal("shared from a hostel it must not")
		}
	}
	if h.useSharedGateway(c, p, a, main.Hex(), "") == nil {
		t.Fatal("shared without a PIN")
	}
	refuse = true
	if h.useSharedGateway(c, p, a, main.Hex(), "1234") == nil || entry(a) != nil {
		t.Fatal("shared a login Fonepay refused")
	}
	refuse = false

	must(h.useSharedGateway(c, p, a, main.Hex(), "1234"))
	creds, err := (&gateway.Service{DB: db, Production: true, FinanceKeys: func() ([]crypto.MasterKey, error) { return crypto.MasterKeys(h.FinanceKey, "") }}).Credentials(ctx, a, fonepay)
	must(err)
	if creds.Secret != key || creds.MerchantCode != "T1" || creds.Password != "one" || pins != 2 {
		t.Fatalf("branch pays through %s, pins %d", creds.MerchantCode, pins)
	}
	if from, _, _ := sees(p, a); from == nil {
		t.Fatal("branch does not say whose Fonepay it uses")
	}
	if _, s, u := sees(p, main); len(s) != 0 || len(u) != 1 || u[0] != "Koteshwor" {
		t.Fatalf("main: sources %v, used by %v", s, u)
	}
	// Changing or removing the source reaches the branches using it, so it takes
	// someone who runs them all: not a warden or an admin of the source alone.
	must(h.assertReachesFollowers(ctx, p, main))
	for _, only := range []*authz.Principal{
		{Role: authz.Warden, HostelIDs: []string{main.Hex()}, AllHostelIDs: p.AllHostelIDs},
		{Role: authz.HostelAdmin, HostelIDs: []string{main.Hex()}, AllHostelIDs: []string{main.Hex()}},
		{Role: authz.HostelAdmin, HostelIDs: []string{main.Hex()}, AllHostelIDs: p.AllHostelIDs, TemporaryCredentialID: "t"},
	} {
		if h.assertReachesFollowers(ctx, only, main) == nil {
			t.Fatalf("%s of the source alone may change a branch's Fonepay", only.Role)
		}
		must(h.assertReachesFollowers(ctx, only, b)) // nobody uses b's: theirs to change
	}
	// A source cannot itself start sharing: its branches would follow a copy.
	setUp(b, "T2", "two")
	if h.useSharedGateway(c, p, main, b.Hex(), "1234") == nil {
		t.Fatal("a shared source became a copy")
	}

	// An unchanged save keeps the branch's open QRs; a new login and a switch-off both arrive.
	was := *entry(a).EnabledAt
	must(h.syncFollowers(ctx, p, main))
	if got := entry(a).EnabledAt; got == nil || !got.Equal(was) {
		t.Fatalf("an unchanged save moved enabledAt from %v to %v", was, got)
	}
	must(h.putSecret(ctx, p, main, fonepay, "GATEWAY_PASSWORD", "new"))
	off := *entry(main)
	off.EnabledAt = nil
	must(h.writeGateway(ctx, main, &off, p))
	must(h.syncFollowers(ctx, p, main))
	if got, _ := h.readSecret(ctx, a, fonepay, "GATEWAY_PASSWORD"); got != "new" || entry(a).EnabledAt != nil {
		t.Fatalf("branch did not follow: password %q, enabled %v", got, entry(a).EnabledAt)
	}

	// Stopping takes the copied keys with it, and leaves the source alone.
	must(h.removeGateway(ctx, p, a, fonepay))
	if n, _ := db.Collection("encryptedsecrets").CountDocuments(ctx, bson.M{"hostelId": a}); n != 0 || entry(a) != nil || entry(main) == nil {
		t.Fatalf("after stopping: %d keys left", n)
	}
}
