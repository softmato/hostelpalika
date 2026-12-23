package support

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

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/ratelimit"
)

func TestLabel(t *testing.T) {
	const id = "65f0c0ffee65f0c0ffee65f0"
	for _, tc := range []struct{ method, path, action, area string }{
		{"POST", "/api/v1/hostel-admin/residents", "Added", "Residents"},
		{"PATCH", "/api/v1/hostel-admin/residents/" + id, "Changed", "Residents"},
		{"DELETE", "/api/v1/hostel-admin/finance/invoices/" + id, "Removed", "Finance · Invoices"},
		{"POST", "/api/v1/hostel-admin/finance/invoices/" + id + "/cancel", "Changed", "Finance · Invoices · Cancel"},
		{"PUT", "/api/v1/hostel-admin/finance/payment-gateways", "Changed", "Finance · Payment gateways"},
		{"PUT", "/api/v1/hostel-admin/kyc", "Changed", "KYC"},
		{"PATCH", "/api/v1/hostel-admin/food/2083-05/Ram Thapa", "Changed", "Food"},
		{"POST", "/api/v1/hostel-admin", "Added", "Portal"},
	} {
		if a, area := label(tc.method, tc.path); a != tc.action || area != tc.area {
			t.Errorf("%s %s = %q %q, want %q %q", tc.method, tc.path, a, area, tc.action, tc.area)
		}
	}
}

// Open → work in the portal → end, against the local compose Mongo in a throwaway db.
func TestSupportSession(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_supporttest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		if doc["_id"] == nil {
			doc["_id"] = bson.NewObjectID()
		}
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return doc["_id"].(bson.ObjectID)
	}
	admin, mod := insert("users", bson.M{"name": "Asha", "role": "SUPERADMIN", "status": "ACTIVE"}), insert("users", bson.M{"name": "Mod"})
	admin2 := insert("users", bson.M{"name": "Demoted", "role": "PUBLIC", "status": "ACTIVE"})
	owner := insert("users", bson.M{"name": "Owner"}) // no email: still told
	second, warden := insert("users", bson.M{"name": "Second", "email": "s@x.np"}), insert("users", bson.M{"name": "Warden", "email": "w@x.np"})
	otherOwner := insert("users", bson.M{"name": "Other"})
	a := insert("hostels", bson.M{"name": "Hostel A", "slug": "hostel-a", "ownerId": owner})
	b := insert("hostels", bson.M{"name": "Hostel B", "slug": "hostel-b", "ownerId": otherOwner})
	gone := insert("hostels", bson.M{"name": "Gone", "slug": "gone", "ownerId": owner, "isDeleted": true})
	insert("hostelmembers", bson.M{"hostelId": a, "userId": second, "role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	insert("hostelmembers", bson.M{"hostelId": a, "userId": warden, "role": "WARDEN", "status": "ACTIVE"})

	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role, hostels ...bson.ObjectID) string {
		t.Helper()
		in := auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex()}
		for _, h := range hostels {
			in.HostelIDs = append(in.HostelIDs, h.Hex())
		}
		s, err := tokens.SignAccess(in)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	super, otherLogin := token(admin, authz.Superadmin), token(admin, authz.Superadmin)
	ownerA, ownerB := token(owner, authz.HostelAdmin, a), token(otherOwner, authz.HostelAdmin, b)

	guards, log := authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil), audit.New(db)
	r := gin.New()
	r.ContextWithFallback = true
	v1 := r.Group("/api/v1")
	v1.Use(guards.LogSupport(log))
	(&Handler{DB: db, Guards: guards, Audit: log, Notify: &notifications.Service{DB: db}, Limiter: ratelimit.New(nil, 100, time.Minute), Now: time.Now,
		ConfirmPin: func(_ context.Context, userID, pin string) error {
			if userID != admin.Hex() && userID != admin2.Hex() || pin != "1234" {
				return httpx.NewError(http.StatusBadRequest, "LOCK_PIN_INCORRECT", "Wrong PIN. Try again.", nil)
			}
			return nil
		}}).Register(v1)
	v1.PATCH("/hostel-admin/residents/:id", authz.Use(guards.RequireHostelAdmin), func(c *gin.Context) {
		p := authz.From(c)
		if p.UserID != admin.Hex() || len(p.HostelIDs) != 1 || p.HostelIDs[0] != a.Hex() {
			t.Errorf("support principal = %+v", p)
		}
		httpx.OK(c, nil, "ok")
	})

	call := func(method, path, bearer, hostel, body string) (int, string, listed) {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+bearer)
		req.Header.Set("Content-Type", "application/json")
		if hostel != "" {
			req.Header.Set(authz.ActiveHostelHeader, hostel)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		var out struct {
			Data      listed `json:"data"`
			ErrorCode string `json:"errorCode"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatalf("%s %s: %v in %s", method, path, err, w.Body)
		}
		return w.Code, out.ErrorCode, out.Data
	}
	count := func(coll string, filter bson.M) int64 {
		t.Helper()
		n, err := db.Collection(coll).CountDocuments(ctx, filter)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	openA, resident := `{"hostelId":"`+a.Hex()+`","pin":"1234"}`, "/hostel-admin/residents/"+bson.NewObjectID().Hex()
	const sessions = "/platform/support-sessions"

	// Nobody but a superadmin with the right PIN and a live hostel gets one.
	for name, tc := range map[string]struct {
		bearer, body string
		status       int
	}{
		"moderator": {token(mod, authz.PlatformModerator), openA, 403}, "hostel admin": {ownerA, openA, 403},
		// The token still says SUPERADMIN; the account no longer does.
		"demoted":      {token(admin2, authz.Superadmin), openA, 403},
		"wrong PIN":    {super, strings.Replace(openA, "1234", "9999", 1), 400},
		"no PIN":       {super, `{"hostelId":"` + a.Hex() + `"}`, 422},
		"deleted":      {super, `{"hostelId":"` + gone.Hex() + `","pin":"1234"}`, 404},
		"not a hostel": {super, `{"hostelId":"` + bson.NewObjectID().Hex() + `","pin":"1234"}`, 404},
	} {
		if status, code, _ := call("POST", sessions, tc.bearer, "", tc.body); status != tc.status {
			t.Errorf("%s: %d %s, want %d", name, status, code, tc.status)
		}
	}
	if status, _, _ := call("PATCH", resident, super, "hostel-a", ""); status != 403 {
		t.Errorf("portal without a session: %d", status)
	}
	if n := count(authz.SupportCollection, bson.M{}) + count("notifications", bson.M{}) + count("auditlogs", bson.M{}); n != 0 {
		t.Fatalf("a refused open left %d rows", n)
	}

	status, code, first := call("POST", sessions, super, "", openA)
	if status != 201 || first.Session.AdminName != "Asha" || first.Session.HostelSlug != "hostel-a" || !first.Session.IsActive || first.Session.EndedAt != nil {
		t.Fatalf("open: %d %s %+v", status, code, first.Session)
	}
	if n := count(authz.SupportCollection, bson.M{"ownerId": owner, "adminId": admin, "hostelId": a}); n != 1 {
		t.Errorf("stored rows = %d", n)
	}
	if status, _, again := call("POST", sessions, super, "", openA); status != 201 || again.Session.ID != first.Session.ID {
		t.Errorf("second open: %d, a new session %v", status, again.Session.ID != first.Session.ID)
	}
	// Told once each: the owner and the other admin, not the warden.
	if n := count("notifications", bson.M{}); n != 2 {
		t.Errorf("open notices = %d, want 2", n)
	}
	if n := count("notifications", bson.M{"userId": owner, "hostelId": a, "priority": "HIGH", "actionUrl": "/hostel-admin/support-access"}); n != 1 {
		t.Errorf("owner notices = %d", n)
	}

	// Only that login, only that hostel, and the write is logged.
	if status, _, _ := call("PATCH", resident, super, "hostel-a", ""); status != 200 {
		t.Errorf("portal in a session: %d", status)
	}
	for name, tc := range map[string][2]string{"another login": {otherLogin, "hostel-a"}, "another hostel": {super, "hostel-b"}} {
		if status, _, _ := call("PATCH", resident, tc[0], tc[1], ""); status != 403 {
			t.Errorf("%s: %d", name, status)
		}
	}
	_, _, seen := call("GET", "/hostel-admin/support-sessions", ownerA, "", "")
	if len(seen.Sessions) != 1 || seen.Sessions[0].Changes != 1 || len(seen.Sessions[0].Log) != 1 || seen.Sessions[0].Log[0].Action != "Changed" || seen.Sessions[0].Log[0].Area != "Residents" {
		t.Errorf("the hostel sees %+v", seen.Sessions)
	}
	if _, _, other := call("GET", "/hostel-admin/support-sessions", ownerB, "hostel-a", ""); len(other.Sessions) != 0 {
		t.Errorf("another hostel sees %+v", other.Sessions)
	}

	// The desk knows which open portal is this login's; the hostel is never told.
	_, _, mine := call("GET", sessions, super, "", "")
	_, _, theirs := call("GET", sessions, otherLogin, "", "")
	if len(mine.Sessions) != 1 || !mine.Sessions[0].IsMine || theirs.Sessions[0].IsMine || seen.Sessions[0].IsMine || !first.Session.IsMine {
		t.Errorf("isMine: own login %+v, other login %+v, hostel %+v", mine.Sessions, theirs.Sessions, seen.Sessions)
	}
	// The same admin's portal open on another device outlives this one.
	_, _, phone := call("POST", sessions, otherLogin, "", openA)
	defer func() {
		if status, _, _ := call("PATCH", resident, otherLogin, "hostel-a", ""); status != 200 {
			t.Errorf("the other device's portal after end: %d", status)
		}
	}()
	if phone.Session.ID == first.Session.ID {
		t.Error("another login was handed this login's session")
	}

	// Ended from inside the portal tab, whose requests all carry the hostel; twice tells once.
	for range 2 {
		status, code, ended := call("POST", sessions+"/"+first.Session.ID+"/end", super, "hostel-a", "")
		if status != 200 || ended.Session.IsActive || ended.Session.EndedAt == nil || ended.Session.Changes != 1 {
			t.Errorf("end: %d %s %+v", status, code, ended.Session)
		}
	}
	if n := count("notifications", bson.M{}); n != 6 { // two opens and one end, two admins each
		t.Errorf("notices after end = %d, want 6", n)
	}
	if status, _, _ := call("PATCH", resident, super, "hostel-a", ""); status != 403 {
		t.Errorf("portal after end: %d", status)
	}
	for action, want := range map[string]int64{"SUPPORT_SESSION_OPENED": 2, authz.SupportChangeAction: 1, "SUPPORT_SESSION_ENDED": 1} {
		if n := count("auditlogs", bson.M{"action": action, "hostelId": a, "actorId": admin}); n != want {
			t.Errorf("%s rows = %d, want %d", action, n, want)
		}
	}
	if _, _, all := call("GET", sessions, super, "", ""); len(all.Sessions) != 2 {
		t.Errorf("platform list = %+v", all.Sessions)
	}
}

type listed struct {
	Session  session `json:"session"`
	Sessions []struct {
		ID      string   `json:"id"`
		IsMine  bool     `json:"isMine"`
		Changes int64    `json:"changes"`
		Log     []change `json:"log"`
	} `json:"sessions"`
}
