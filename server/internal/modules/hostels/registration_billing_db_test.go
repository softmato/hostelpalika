package hostels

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
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// An owner of two unrelated hostels, at the address of one: that one and its branches only.
func TestRegistrationAtAClient(t *testing.T) {
	ctx := context.Background()
	client, _, err := appmongo.Connect(ctx, fixture.URI)
	if err != nil {
		t.Skip("contract Mongo not running:", err)
	}
	db := client.Database("hostelpalika_contract_registration")
	t.Cleanup(func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) })
	if err := db.Drop(ctx); err != nil {
		t.Fatal(err)
	}
	owner, theirs, branch, other := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	for coll, docs := range map[string][]any{
		"users": {bson.M{"_id": owner, "role": "HOSTEL_ADMIN", "status": "ACTIVE", "hostelIds": bson.A{theirs, branch, other}}},
		"hostels": {
			bson.M{"_id": theirs, "name": "Wow", "slug": "wow", "ownerId": owner, "status": "PUBLISHED"},
			bson.M{"_id": branch, "name": "Wow Two", "slug": "wow-two", "ownerId": owner, "parentHostelId": theirs, "status": "PUBLISHED"},
			bson.M{"_id": other, "name": "Other", "slug": "other", "ownerId": owner, "status": "PUBLISHED"},
		},
		nativebrand.Collection: {bson.M{"hostelId": theirs, "slug": "wow", "stage": "LIVE", "web": bson.M{"host": "portal.wow.test"}}},
	} {
		if _, err := db.Collection(coll).InsertMany(ctx, docs); err != nil {
			t.Fatal(err)
		}
	}

	tokens := auth.NewTokens(strings.Repeat("a", 40), strings.Repeat("r", 40), time.Minute, time.Hour)
	r := &RegistrationBilling{DB: db, Guards: authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)}
	router := gin.New()
	router.ContextWithFallback = true
	router.Use(nativebrand.Middleware(nativebrand.For(db)))
	router.GET("/:hostelId", func(c *gin.Context) {
		if _, _, ok := r.owned(c); ok {
			c.Status(http.StatusOK)
		}
	})
	for _, tc := range []struct {
		name, at string
		hostel   bson.ObjectID
		want     int
	}{
		{"theirs", "portal.wow.test", theirs, 200},
		{"their branch", "portal.wow.test", branch, 200},
		{"the other hostel", "portal.wow.test", other, 403},
		{"the other hostel, on ours", "", other, 200},
	} {
		token, err := tokens.SignAccess(auth.TokenInput{UserID: owner.Hex(), Role: string(authz.HostelAdmin), HostelIDs: []string{theirs.Hex(), branch.Hex(), other.Hex()}, At: tc.at})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodGet, "/"+tc.hostel.Hex(), nil)
		req.Header.Set("Authorization", "Bearer "+token)
		if tc.at != "" {
			req.Header.Set(nativebrand.HostHeader, tc.at)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("%s: %d %s, want %d", tc.name, w.Code, w.Body, tc.want)
		}
	}
}
