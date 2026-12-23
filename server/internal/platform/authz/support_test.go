package authz

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

func TestAssertOwnAccount(t *testing.T) {
	code := func(err error) string {
		var e *httpx.Error
		if errors.As(err, &e) {
			return e.ErrorCode
		}
		return ""
	}
	owner := bson.NewObjectID()
	support := &Principal{UserID: "admin", Support: &Support{OwnerID: owner}}
	if code(AssertOwnAccount(support)) != "SUPPORT_SESSION_FORBIDDEN" || code(AssertOwnAccount(&Principal{TemporaryCredentialID: "t"})) != "TEMPORARY_CREDENTIAL_FORBIDDEN" ||
		AssertOwnAccount(&Principal{UserID: "u"}) != nil {
		t.Error("only the account's own login passes")
	}
	if support.OwnerUserID() != owner.Hex() || (&Principal{UserID: "u"}).OwnerUserID() != "u" {
		t.Error("the owner is the hostel's in support, else the caller")
	}
}

// Against the local compose Mongo in a throwaway db; skipped when it is down.
func TestSupportSession(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_supportguardtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	gin.SetMode(gin.ReleaseMode)

	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	g := New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)
	now := time.Now()
	past, future := now.Add(-time.Hour), now.Add(time.Hour)
	id := bson.NewObjectID
	admin, login, otherLogin, owner := id(), id(), id(), id()
	open, expired, ended, other := id(), id(), id(), id()
	must := func(_ any, err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(db.Collection("sessions").InsertMany(ctx, []any{bson.M{"_id": login, "revokedAt": nil}, bson.M{"_id": otherLogin, "revokedAt": nil}}))
	must(db.Collection("hostels").InsertMany(ctx, []any{bson.M{"_id": open, "slug": "open"}, bson.M{"_id": expired, "slug": "expired"},
		bson.M{"_id": ended, "slug": "ended"}, bson.M{"_id": other, "slug": "other"}}))
	session := id()
	row := func(sid, hostel bson.ObjectID, slug string, expires time.Time, end any) bson.M {
		return bson.M{"_id": sid, "adminId": admin, "loginId": login.Hex(), "hostelId": hostel, "hostelSlug": slug, "ownerId": owner, "expiresAt": expires, "endedAt": end, "changes": 0, "createdAt": now}
	}
	must(db.Collection(SupportCollection).InsertMany(ctx, []any{row(session, open, "open", future, nil), row(id(), expired, "expired", past, nil), row(id(), ended, "ended", future, past)}))

	token := func(role Role, sid bson.ObjectID) string {
		s, err := tokens.SignAccess(auth.TokenInput{UserID: admin.Hex(), Role: string(role), SessionID: sid.Hex()})
		must(nil, err)
		return s
	}
	load := func(tok, path, header string) *Principal {
		t.Helper()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("GET", path, nil)
		c.Request.Header.Set("Authorization", "Bearer "+tok)
		c.Request.Header.Set(ActiveHostelHeader, header)
		p, err := g.Require(c)
		must(nil, err)
		return p
	}
	super := token(Superadmin, login)
	for name, tc := range map[string]struct {
		tok, path, header string
		in                bool
	}{
		"by slug":       {super, "/api/v1/hostel-admin/x", "open", true},
		"by id":         {super, "/api/v1/hostel-admin/x", open.Hex(), true},
		"by query":      {super, "/api/v1/hostel-admin/x?workspace=open", "", true},
		"no hostel":     {super, "/api/v1/hostel-admin/x", "", false},
		"expired":       {super, "/api/v1/hostel-admin/x", "expired", false},
		"ended":         {super, "/api/v1/hostel-admin/x", "ended", false},
		"other hostel":  {super, "/api/v1/hostel-admin/x", "other", false},
		"other login":   {token(Superadmin, otherLogin), "/api/v1/hostel-admin/x", "open", false},
		"moderator":     {token(PlatformModerator, login), "/api/v1/hostel-admin/x", "open", false},
		"platform path": {super, "/api/v1/platform/support-sessions", "open", false},
	} {
		p := load(tc.tok, tc.path, tc.header)
		if (p.Support != nil) != tc.in || (p.Role == HostelAdmin) != tc.in || p.UserID != admin.Hex() {
			t.Errorf("%s: %+v", name, p)
		}
		if tc.in && (!slices.Equal(p.HostelIDs, []string{open.Hex()}) || p.OwnerUserID() != owner.Hex()) {
			t.Errorf("%s: scope %v, owner %s", name, p.HostelIDs, p.OwnerUserID())
		}
	}

	// A browser tab left open past its session is refused, never answered as the plain
	// superadmin; and ?workspace= never opens a write.
	for name, tc := range map[string]struct {
		method, path, header string
		want                 error
	}{
		"cookie, live":         {"PATCH", "/api/v1/hostel-admin/x", "open", nil},
		"cookie, expired":      {"PATCH", "/api/v1/hostel-admin/x", "expired", errSupportEnded},
		"cookie, ended":        {"GET", "/api/v1/hostel-admin/x", "ended", errSupportEnded},
		"cookie, other hostel": {"PATCH", "/api/v1/hostel-admin/x", "other", errSupportEnded},
		"cookie, platform":     {"PATCH", "/api/v1/platform/x", "ended", nil},
		"cookie, no hostel":    {"PATCH", "/api/v1/hostel-admin/x", "", nil},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(tc.method, tc.path, nil)
		c.Request.AddCookie(&http.Cookie{Name: "hostelpalika_access_token", Value: super})
		c.Request.Header.Set(ActiveHostelHeader, tc.header)
		if _, err := g.Load(c); err != tc.want {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("PATCH", "/api/v1/hostel-admin/x?workspace=open", nil)
	c.Request.AddCookie(&http.Cookie{Name: "hostelpalika_access_token", Value: super})
	if p, err := g.Load(c); err != nil || p == nil || p.Support != nil {
		t.Errorf("a write by query opened the portal: %+v %v", p, err)
	}

	e := gin.New()
	e.Use(gin.CustomRecoveryWithWriter(io.Discard, func(c *gin.Context, _ any) { c.AbortWithStatus(http.StatusInternalServerError) }), g.LogSupport(audit.New(db)))
	h := e.Group("/api/v1/hostel-admin", Use(g.RequireHostelAdmin))
	h.Any("/rooms", func(c *gin.Context) { c.Status(http.StatusOK) })
	h.POST("/crash", func(*gin.Context) { panic("after the write") })
	h.POST("/bad", func(c *gin.Context) { c.Status(http.StatusUnprocessableEntity) })
	h.POST("/residents/existing/check", func(c *gin.Context) { c.Status(http.StatusOK) })
	for _, r := range [][2]string{{"GET", "/rooms"}, {"POST", "/bad"}, {"POST", "/residents/existing/check"}, {"PATCH", "/rooms"}, {"POST", "/crash"}} {
		req := httptest.NewRequest(r[0], "/api/v1/hostel-admin"+r[1], nil)
		req.Header.Set("Authorization", "Bearer "+super)
		req.Header.Set(ActiveHostelHeader, "open")
		e.ServeHTTP(httptest.NewRecorder(), req)
	}
	var logged []struct {
		ActorID  bson.ObjectID     `bson:"actorId"`
		HostelID bson.ObjectID     `bson:"hostelId"`
		EntityID string            `bson:"entityId"`
		Action   string            `bson:"action"`
		Metadata map[string]string `bson:"metadata"`
	}
	cur, err := db.Collection("auditlogs").Find(ctx, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	must(nil, err)
	must(nil, cur.All(ctx, &logged))
	if len(logged) != 2 || logged[1].Metadata["path"] != "/api/v1/hostel-admin/crash" || logged[0].Action != SupportChangeAction || logged[0].ActorID != admin || logged[0].HostelID != open ||
		logged[0].EntityID != session.Hex() || logged[0].Metadata["method"] != "PATCH" || logged[0].Metadata["path"] != "/api/v1/hostel-admin/rooms" {
		t.Errorf("one row for the change and one for the crash, got %+v", logged)
	}
	var s Support
	must(nil, db.Collection(SupportCollection).FindOne(ctx, bson.D{{Key: "_id", Value: session}}).Decode(&s))
	if s.Changes != 2 {
		t.Errorf("changes = %d, want 2", s.Changes)
	}
}
