package users

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/ratelimit"
)

// A temporary login opens the whole account at our address, so a session of a client's
// address makes none for somebody who also has a hostel elsewhere.
func TestTemporaryLoginAtAClient(t *testing.T) {
	ctx := context.Background()
	client, _, err := appmongo.Connect(ctx, fixture.URI)
	if err != nil {
		t.Skip("contract Mongo not running:", err)
	}
	db := client.Database("hostelpalika_contract_templogin")
	t.Cleanup(func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) })
	if err := db.Drop(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.ResetGroup(ctx, db, "native-brand"); err != nil {
		t.Fatal(err)
	}
	var u struct {
		ID bson.ObjectID `bson:"_id"`
	}
	if err := db.Collection("users").FindOne(ctx, bson.D{{Key: "email", Value: "two.homes@contract.test"}}).Decode(&u); err != nil {
		t.Fatal(err)
	}

	tokens := auth.NewTokens(strings.Repeat("a", 40), strings.Repeat("r", 40), time.Minute, time.Hour)
	router := gin.New()
	router.ContextWithFallback = true
	router.Use(nativebrand.Middleware(nativebrand.For(db)))
	(&SelfService{DB: db, Guards: authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil), Limiter: ratelimit.New(nil, 100, time.Hour),
		Audit: audit.New(db), Now: time.Now}).Register(router.Group("/api/v1"))
	ask := func(name string, want int, code string, hostels ...bson.ObjectID) {
		t.Helper()
		ids := make([]string, len(hostels))
		for i, id := range hostels {
			ids[i] = id.Hex()
		}
		token, err := tokens.SignAccess(auth.TokenInput{UserID: u.ID.Hex(), Role: string(authz.Warden), HostelIDs: ids, At: "portal.live.test"})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/v1/users/temporary-credentials", strings.NewReader(`{"username":"helper-one"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set(nativebrand.HostHeader, "portal.live.test")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want || !strings.Contains(w.Body.String(), code) {
			t.Errorf("%s: %d %s, want %d %s", name, w.Code, w.Body, want, code)
		}
	}

	// What the account has now, not what this token says of it.
	ask("two homes", http.StatusForbidden, "OUR_ADDRESS_ONLY", fixture.NativeBranch)
	if _, err := db.Collection("users").UpdateOne(ctx, bson.D{{Key: "_id", Value: u.ID}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "hostelIds", Value: bson.A{fixture.NativeBranch}}}}}); err != nil {
		t.Fatal(err)
	}
	ask("this client alone", http.StatusCreated, "helper-one", fixture.NativeBranch)
}
