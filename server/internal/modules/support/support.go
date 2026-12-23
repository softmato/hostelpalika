// Package support opens and ends a superadmin's support session: one hour inside
// a hostel's own portal, as its admin (authz.Support does the rest). The hostel's
// admins are told when it opens and ends, and can read every change made in it.
package support

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
	"golang.org/x/sync/errgroup"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/modules/residents"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/ratelimit"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

const (
	sessionLasts = time.Hour
	listLimit    = 50
	logLimit     = 200
)

var pinRe = regexp.MustCompile(`^\d{4}$`)

type Handler struct {
	DB      *mongo.Database
	Guards  *authz.Guards
	Audit   *audit.Log
	Notify  *notifications.Service
	Limiter *ratelimit.Limiter
	// ConfirmPin is the auth module's ConfirmLockPin: the superadmin's own PIN.
	ConfirmPin func(ctx context.Context, userID, pin string) error
	Now        func() time.Time
}

func (h *Handler) Register(v1 *gin.RouterGroup) {
	super := authz.Use(h.Guards.RequireSuperadmin)
	v1.GET("/platform/support-sessions", super, h.list)
	v1.POST("/platform/support-sessions", super, h.open)
	v1.POST("/platform/support-sessions/:id/end", super, h.end)
	v1.GET("/hostel-admin/support-sessions", authz.Use(h.Guards.RequireHostelAdmin), h.hostelList)
}

type session struct {
	ID         string  `json:"id"`
	AdminName  string  `json:"adminName"`
	Changes    int64   `json:"changes"`
	CreatedAt  string  `json:"createdAt"`
	EndedAt    *string `json:"endedAt"`
	ExpiresAt  string  `json:"expiresAt"`
	HostelID   string  `json:"hostelId"`
	HostelName string  `json:"hostelName"`
	HostelSlug string  `json:"hostelSlug"`
	IsActive   bool    `json:"isActive"`
	// IsMine: opened by the login that asks, so it can go back in without the PIN.
	// Only on the platform's own answers.
	IsMine bool `json:"isMine,omitempty"`
}

type sessionOut struct {
	Session session `json:"session"`
}

type listOut struct {
	Sessions []session `json:"sessions"`
}

type change struct {
	ID     string `json:"id"`
	At     string `json:"at"`
	Action string `json:"action"`
	Area   string `json:"area"`
}

type loggedSession struct {
	session
	Log []change `json:"log"`
}

func (h *Handler) serialize(s *authz.Support) session {
	out := session{ID: s.ID.Hex(), AdminName: s.AdminName, Changes: s.Changes, CreatedAt: httpx.ISO(s.CreatedAt), ExpiresAt: httpx.ISO(s.ExpiresAt),
		HostelID: s.HostelID.Hex(), HostelName: s.HostelName, HostelSlug: s.HostelSlug, IsActive: s.EndedAt == nil && s.ExpiresAt.After(h.Now())}
	if s.EndedAt != nil {
		at := httpx.ISO(*s.EndedAt)
		out.EndedAt = &at
	}
	return out
}

// platformSession is serialize for the superadmin side, which also learns whose it is.
func (h *Handler) platformSession(p *authz.Principal, s *authz.Support) session {
	out := h.serialize(s)
	out.IsMine = s.AdminID.Hex() == p.UserID && s.LoginID == p.SessionID
	return out
}

func (h *Handler) coll() *mongo.Collection { return h.DB.Collection(authz.SupportCollection) }

func (h *Handler) open(c *gin.Context) {
	p := authz.From(c)
	if err := authz.AssertPrimaryCredential(p); err != nil {
		httpx.Fail(c, err)
		return
	}
	// The session is tied to the login that typed the PIN.
	if p.SessionID == "" {
		httpx.Fail(c, httpx.NewError(http.StatusForbidden, "SESSION_REQUIRED", "Sign in again to open a hostel's portal.", nil))
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	ref, _ := f.Str("hostelId", valid.S{Trim: true, Min: 1, MinMsg: "Pick a hostel."})
	pin, _ := f.Str("pin", valid.S{Re: pinRe, ReMsg: "Enter your 4-digit PIN."})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	s, created, err := h.start(c, p, ref, pin)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if created {
		h.tell(c, s, "HostelPalika support opened your portal",
			fmt.Sprintf("%s from HostelPalika support opened the portal of %s for up to 1 hour. Every change they make is listed under Support access.", s.AdminName, s.HostelName))
	}
	httpx.Write(c, http.StatusCreated, sessionOut{h.platformSession(p, s)}, "Support session opened")
}

func (h *Handler) start(c *gin.Context, p *authz.Principal, ref, pin string) (*authz.Support, bool, error) {
	// ConfirmPin blocks the PIN after ten wrong tries; this only slows a burst down.
	if err := h.Limiter.Subject(c, "support-session", p.UserID, 30, 15*time.Minute); err != nil {
		return nil, false, err
	}
	if err := h.ConfirmPin(c, p.UserID, pin); err != nil {
		return nil, false, err
	}
	hostelID, err := httpx.OID(ref, "hostel id")
	if err != nil {
		return nil, false, err
	}
	var hostel struct {
		Name    string        `bson:"name"`
		OwnerID bson.ObjectID `bson:"ownerId"`
		Slug    string        `bson:"slug"`
	}
	err = h.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: hostelID}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}, {Key: "ownerId", Value: 1}, {Key: "slug", Value: 1}})).Decode(&hostel)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, false, httpx.NewError(http.StatusNotFound, "HOSTEL_NOT_FOUND", "Hostel not found.", nil)
	}
	if err != nil {
		return nil, false, err
	}
	if live, err := h.Guards.SupportFor(c, p.UserID, p.SessionID, hostelID.Hex()); err != nil || live != nil {
		return live, false, err
	}
	adminID, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		return nil, false, err
	}
	var admin struct {
		Name string `bson:"name"`
	}
	// The account as it is now, not as the token remembers it.
	err = h.DB.Collection("users").FindOne(c, bson.D{{Key: "_id", Value: adminID}, {Key: "role", Value: string(authz.Superadmin)}, {Key: "status", Value: "ACTIVE"}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&admin)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, false, httpx.NewError(http.StatusForbidden, "FORBIDDEN", "This role is not allowed to perform this action.", nil)
	}
	if err != nil {
		return nil, false, err
	}
	now := h.Now().UTC().Truncate(time.Millisecond)
	s := &authz.Support{ID: bson.NewObjectID(), AdminID: adminID, AdminName: admin.Name, LoginID: p.SessionID, HostelID: hostelID, HostelName: hostel.Name,
		HostelSlug: hostel.Slug, OwnerID: hostel.OwnerID, ExpiresAt: now.Add(sessionLasts), CreatedAt: now}
	// The audit row first: no session may exist that the log does not know of.
	if err := h.audit(c, s, adminID, "SUPPORT_SESSION_OPENED", bson.D{{Key: "expiresAt", Value: httpx.ISO(s.ExpiresAt)}, {Key: "hostelName", Value: s.HostelName}}); err != nil {
		return nil, false, err
	}
	_, err = h.coll().InsertOne(c, bson.D{{Key: "_id", Value: s.ID}, {Key: "adminId", Value: s.AdminID}, {Key: "adminName", Value: s.AdminName}, {Key: "loginId", Value: s.LoginID},
		{Key: "hostelId", Value: s.HostelID}, {Key: "hostelName", Value: s.HostelName}, {Key: "hostelSlug", Value: s.HostelSlug}, {Key: "ownerId", Value: s.OwnerID},
		{Key: "changes", Value: 0}, {Key: "expiresAt", Value: s.ExpiresAt}, {Key: "endedAt", Value: nil}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}})
	return s, true, err
}

func (h *Handler) end(c *gin.Context) {
	id, err := httpx.OID(c.Param("id"), "support session id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var s authz.Support
	err = h.coll().FindOne(c, bson.D{{Key: "_id", Value: id}}).Decode(&s)
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = httpx.NewError(http.StatusNotFound, "SUPPORT_SESSION_NOT_FOUND", "Support session was not found.", nil)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	now := h.Now().UTC().Truncate(time.Millisecond)
	// Every open row of that login on that hostel: two quick clicks may have opened
	// two. Not the same admin's other device: closing a browser tab ends this too.
	res, err := h.coll().UpdateMany(c, bson.D{{Key: "adminId", Value: s.AdminID}, {Key: "loginId", Value: s.LoginID}, {Key: "hostelId", Value: s.HostelID}, {Key: "endedAt", Value: nil}, {Key: "expiresAt", Value: bson.D{{Key: "$gt", Value: now}}}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "endedAt", Value: now}, {Key: "updatedAt", Value: now}}}})
	if err == nil {
		err = h.coll().FindOne(c, bson.D{{Key: "_id", Value: id}}).Decode(&s) // the final count of changes
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if res.ModifiedCount > 0 {
		actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
		if err := h.audit(c, &s, actor, "SUPPORT_SESSION_ENDED", bson.D{{Key: "changes", Value: s.Changes}, {Key: "hostelName", Value: s.HostelName}}); err != nil {
			slog.ErrorContext(c, "support_end_audit_failed", "category", "auth", "error", err.Error())
		}
		h.tell(c, &s, "HostelPalika support left your portal", fmt.Sprintf("%s from HostelPalika support closed the portal of %s. %s", s.AdminName, s.HostelName, madeChanges(s.Changes)))
	}
	httpx.OK(c, sessionOut{h.platformSession(authz.From(c), &s)}, "Support session ended")
}

func madeChanges(n int64) string {
	switch n {
	case 0:
		return "They made no changes."
	case 1:
		return "They made 1 change. See it under Support access."
	}
	return fmt.Sprintf("They made %d changes. See them under Support access.", n)
}

func (h *Handler) audit(ctx context.Context, s *authz.Support, actor bson.ObjectID, action string, meta bson.D) error {
	return h.Audit.Write(ctx, audit.Entry{Action: action, ActorID: actor, EntityID: s.ID.Hex(), EntityType: authz.SupportEntity, HostelID: s.HostelID, Metadata: meta})
}

// tell puts a row in every hostel admin's bell and a push on their phone. HIGH
// passes a muted category and quiet hours: somebody is inside their portal.
func (h *Handler) tell(ctx context.Context, s *authz.Support, title, body string) {
	ids, err := residents.HostelStaffUserIDs(ctx, h.DB, s.HostelID, true) // not HostelAdminContacts: that drops an owner with no email
	told := 0
	for _, id := range ids {
		if _, cerr := h.Notify.CreateInApp(ctx, notifications.Input{ActionURL: "/hostel-admin/support-access", Body: body, Category: "ACCOUNT", CreatedBy: s.AdminID.Hex(),
			Data:     ordered.Map{{Key: "hostelSlug", Value: s.HostelSlug}, {Key: "supportSessionId", Value: s.ID.Hex()}, {Key: "type", Value: notifications.SupportSessionType}},
			HostelID: s.HostelID.Hex(), Priority: "HIGH", Title: title, UserID: id}); cerr != nil {
			err = cerr
			continue
		}
		told++
	}
	if told == 0 || err != nil {
		slog.ErrorContext(ctx, "support_session_notice_failed", "category", "auth", "sessionId", s.ID.Hex(), "hostelId", s.HostelID.Hex(), "told", told, "error", fmt.Sprint(err))
	}
}

func (h *Handler) sessions(ctx context.Context, filter bson.D) ([]authz.Support, error) {
	// By _id: newest first on the index every collection has.
	cur, err := h.coll().Find(ctx, filter, options.Find().SetSort(bson.D{{Key: "_id", Value: -1}}).SetLimit(listLimit))
	if err != nil {
		return nil, err
	}
	var rows []authz.Support
	return rows, cur.All(ctx, &rows)
}

func (h *Handler) list(c *gin.Context) {
	rows, err := h.sessions(c, bson.D{})
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out := listOut{Sessions: make([]session, len(rows))}
	for i := range rows {
		out.Sessions[i] = h.platformSession(authz.From(c), &rows[i])
	}
	httpx.OK(c, out, "Support sessions loaded")
}

func (h *Handler) hostelList(c *gin.Context) {
	ids := bson.A{}
	for _, id := range authz.From(c).HostelIDs {
		if oid, err := bson.ObjectIDFromHex(id); err == nil {
			ids = append(ids, oid)
		}
	}
	rows, err := h.sessions(c, bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: ids}}}})
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out := struct {
		Sessions []loggedSession `json:"sessions"`
	}{make([]loggedSession, len(rows))}
	g, ctx := errgroup.WithContext(c)
	g.SetLimit(8)
	for i := range rows {
		g.Go(func() (err error) {
			out.Sessions[i].session = h.serialize(&rows[i])
			out.Sessions[i].Log, err = h.changes(ctx, &rows[i])
			return err
		})
	}
	if err := g.Wait(); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Support sessions loaded")
}

func (h *Handler) changes(ctx context.Context, s *authz.Support) ([]change, error) {
	cur, err := h.DB.Collection("auditlogs").Find(ctx, bson.D{{Key: "entityType", Value: authz.SupportEntity}, {Key: "entityId", Value: s.ID.Hex()}, {Key: "action", Value: authz.SupportChangeAction}},
		options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(logLimit).SetProjection(bson.D{{Key: "createdAt", Value: 1}, {Key: "metadata", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID        bson.ObjectID `bson:"_id"`
		CreatedAt time.Time     `bson:"createdAt"`
		Metadata  struct {
			Method string `bson:"method"`
			Path   string `bson:"path"`
		} `bson:"metadata"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := make([]change, len(rows))
	for i, r := range rows {
		action, area := label(r.Metadata.Method, r.Metadata.Path)
		out[i] = change{ID: r.ID.Hex(), At: httpx.ISO(r.CreatedAt), Action: action, Area: area}
	}
	return out, nil
}

var (
	// A path word: ids, dates and names typed into a URL are not one.
	wordRe = regexp.MustCompile(`^[a-z]+(-[a-z]+)*$`)
	upper  = map[string]string{"kyc": "KYC", "sos": "SOS", "qr": "QR", "pdf": "PDF"}
)

// label turns a logged request into what a hostel admin reads: "Changed", "Finance · Invoices".
func label(method, path string) (action, area string) {
	var words []string
	inside := false // the path names one existing thing, so a POST under it changes that thing
	for _, s := range strings.Split(strings.TrimPrefix(path, "/api/v1/"), "/") {
		switch {
		case s == "" || s == "hostel-admin":
		case !wordRe.MatchString(s):
			inside = true
		case upper[s] != "":
			words = append(words, upper[s])
		default:
			words = append(words, strings.ToUpper(s[:1])+strings.ReplaceAll(s[1:], "-", " "))
		}
	}
	area = strings.Join(words, " · ")
	if area == "" {
		area = "Portal"
	}
	switch {
	case method == http.MethodDelete:
		action = "Removed"
	case method == http.MethodPost && !inside:
		action = "Added"
	default:
		action = "Changed"
	}
	return action, area
}
