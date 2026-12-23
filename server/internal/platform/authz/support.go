package authz

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
)

// A support session is a superadmin working inside one hostel's own portal for a
// limited time (modules/support opens and ends it). While it is live, a request
// from that superadmin's browser naming that hostel in x-hostel-id is answered as
// the hostel's admin: every hostel-admin route works, scoped to that one hostel,
// with the superadmin's own user id as the actor. No token or cookie carries it,
// so ending it bites on the next request.

const (
	SupportCollection = "supportsessions"
	// SupportChangeAction is the audit row of one write made in a support session.
	SupportChangeAction = "SUPPORT_CHANGE"
	SupportEntity       = "SupportSession"
	// WorkspaceQuery names the hostel on a URL that cannot carry a header (an <img src>).
	WorkspaceQuery = "workspace"

	supportKey = "authz.support"
)

// Support is one supportsessions row.
type Support struct {
	ID        bson.ObjectID `bson:"_id"`
	AdminID   bson.ObjectID `bson:"adminId"`
	AdminName string        `bson:"adminName"`
	// The login that typed the PIN: no other device of the same superadmin gets in.
	LoginID    string        `bson:"loginId"`
	HostelID   bson.ObjectID `bson:"hostelId"`
	HostelName string        `bson:"hostelName"`
	HostelSlug string        `bson:"hostelSlug"`
	OwnerID    bson.ObjectID `bson:"ownerId"`
	Changes    int64         `bson:"changes"`
	ExpiresAt  time.Time     `bson:"expiresAt"`
	EndedAt    *time.Time    `bson:"endedAt"`
	CreatedAt  time.Time     `bson:"createdAt"`
}

// errSupportEnded: a hostel's portal tab left open past its session. Falling back to
// the plain superadmin would let its writes through unlogged on the routes that take one.
var errSupportEnded = authErr(http.StatusForbidden, "SUPPORT_SESSION_ENDED", "This support session has ended. Open the portal again from Support.")

var errSupportAccount = authErr(http.StatusForbidden, "SUPPORT_SESSION_FORBIDDEN", "This belongs to the owner's own account, so it can't be done from a support session.")

// OwnerUserID is whose hostels, feed and KYC a request reads: the hostel's owner in
// a support session, else the caller. Never the actor of a write: that is UserID.
func (p *Principal) OwnerUserID() string {
	if p.Support != nil {
		return p.Support.OwnerID.Hex()
	}
	return p.UserID
}

// AssertOwnAccount refuses a borrowed login and a support session: passwords, PINs
// and logins belong to a person, and in a support session that would be the superadmin's.
func AssertOwnAccount(p *Principal) error {
	if p.Support != nil {
		return errSupportAccount
	}
	return AssertPrimaryCredential(p)
}

// SupportFor is the live support session this superadmin login has on the hostel
// `ref` names (id or slug); nil when there is none.
// ponytail: no index; one row per opened session, add {adminId, hostelId} if it ever grows.
func (g *Guards) SupportFor(ctx context.Context, userID, loginID, ref string) (*Support, error) {
	uid, err := bson.ObjectIDFromHex(userID)
	ref = strings.TrimSpace(ref)
	if err != nil || loginID == "" || ref == "" {
		return nil, nil
	}
	hostel := bson.E{Key: "hostelSlug", Value: ref}
	if id, err := bson.ObjectIDFromHex(ref); err == nil {
		hostel = bson.E{Key: "hostelId", Value: id}
	}
	var s Support
	err = g.DB.Collection(SupportCollection).FindOne(ctx, bson.D{{Key: "adminId", Value: uid}, {Key: "loginId", Value: loginID}, hostel,
		{Key: "endedAt", Value: nil}, {Key: "expiresAt", Value: bson.D{{Key: "$gt", Value: g.now()}}}},
		options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: -1}})).Decode(&s)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// SupportRef is the hostel a request names, by header or, for an <img>, by query.
// Never by query on a write: a header is what another site cannot make a browser send.
func SupportRef(c *gin.Context) string {
	if h := strings.TrimSpace(c.GetHeader(ActiveHostelHeader)); h != "" || !isRead(c.Request.Method) {
		return h
	}
	return strings.TrimSpace(c.Query(WorkspaceQuery))
}

// applySupport turns a superadmin's request from a hostel's portal tab into that
// hostel's admin. The platform's own routes never change hands.
func (g *Guards) applySupport(c *gin.Context, p *Principal) error {
	if p.Role != Superadmin || strings.HasPrefix(c.Request.URL.Path, "/api/v1/platform/") {
		return nil
	}
	ref := SupportRef(c)
	s, err := g.SupportFor(c, p.UserID, p.SessionID, ref)
	if err != nil {
		return err
	}
	if s == nil {
		// Browsers only: the app may carry a hostel left over from another account.
		if ref != "" && auth.BearerToken(c.GetHeader("Authorization")) == "" {
			return errSupportEnded
		}
		return nil
	}
	p.Role, p.HostelIDs, p.Support = HostelAdmin, []string{s.HostelID.Hex()}, s
	c.Set(supportKey, s)
	return nil
}

// supportAsks are POSTs that only ask a question: nothing changed, nothing to log.
var supportAsks = []string{"/residents/existing/check", "/expenses/receipt/read"}

// LogSupport writes one audit row for every write a support session gets through,
// so the hostel can read exactly what was done in its portal.
func (g *Guards) LogSupport(log *audit.Log) gin.HandlerFunc {
	return func(c *gin.Context) {
		defer g.logSupport(c, log) // deferred: a handler that wrote and then panicked is logged too
		c.Next()
	}
}

func (g *Guards) logSupport(c *gin.Context, log *audit.Log) {
	v, ok := c.Get(supportKey)
	path := c.Request.URL.Path
	if !ok || isRead(c.Request.Method) || c.Writer.Status() >= http.StatusBadRequest || NotHostelData(path) {
		return
	}
	for _, ask := range supportAsks {
		if strings.HasSuffix(path, ask) {
			return
		}
	}
	s := v.(*Support)
	ctx := context.WithoutCancel(c.Request.Context()) // the change is made: a closed tab must not lose its row
	err := log.Write(ctx, audit.Entry{Action: SupportChangeAction, ActorID: s.AdminID, EntityID: s.ID.Hex(), EntityType: SupportEntity, HostelID: s.HostelID,
		Metadata: bson.D{{Key: "method", Value: c.Request.Method}, {Key: "path", Value: path}}, IPAddress: c.ClientIP(), UserAgent: c.GetHeader("User-Agent")})
	if err == nil {
		_, err = g.DB.Collection(SupportCollection).UpdateOne(ctx, bson.D{{Key: "_id", Value: s.ID}},
			bson.D{{Key: "$inc", Value: bson.D{{Key: "changes", Value: 1}}}, {Key: "$set", Value: bson.D{{Key: "updatedAt", Value: g.now()}}}})
	}
	if err != nil {
		slog.ErrorContext(ctx, "support_change_log_failed", "category", "auth", "error", err.Error())
	}
}
