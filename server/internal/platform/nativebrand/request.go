package nativebrand

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
)

// HostHeader is how our own site, and the standby's switch, name the address a visitor is
// on when they call the API for them. A visitor who invents one only narrows what they get:
// a client's address may do less than ours, never more.
const HostHeader = "X-Brand-Host"

type atKey struct{}

// Middleware notes which client's address a request came in on, whatever the brand's state.
// On our own addresses, and in the app, there is none.
func Middleware(s *Store) gin.HandlerFunc {
	return func(c *gin.Context) {
		host := c.GetHeader(HostHeader)
		if host == "" {
			host = c.Request.Host
		}
		row, err := s.ByHost(c, host)
		if err != nil {
			// Never known since start-up: our own site must still answer.
			slog.ErrorContext(c, "native brands: address not checked", "err", err)
		}
		var refused *httpx.Error
		switch {
		case row != nil && crossSite(c.Request, row.Web.Host):
			refused = httpx.NewError(http.StatusForbidden, "ORIGIN_NOT_ALLOWED", "This was sent from another website.", nil)
		case row != nil || c.GetHeader(HostHeader) == "":
		case err != nil:
			// Whose it is cannot be told, and as ours it would open more than it may.
			refused = httpx.NewError(http.StatusServiceUnavailable, "BRAND_NOT_READ", "This address could not be checked just now. Please try again.", nil)
		default:
			// Caddy names every client address it lets through; one we have not added is nobody's.
			refused = httpx.NewError(http.StatusNotFound, "BRAND_NOT_FOUND", "No hostel portal at this address.", nil)
		}
		if refused != nil {
			httpx.Fail(c, refused)
			c.Abort()
			return
		}
		if row != nil {
			c.Request = c.Request.WithContext(With(c.Request.Context(), row))
		}
		c.Next()
	}
}

// crossSite: a page of another site sent this write. The session cookies are SameSite=Lax,
// and every other name under the client's domain (wow.com for portal.wow.com) is the same
// site to a browser. The phone app and other servers send no Origin.
func crossSite(r *http.Request, host string) bool {
	origin := r.Header.Get("Origin")
	if origin == "" || r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions {
		return false
	}
	u, err := url.Parse(origin)
	return err != nil || !strings.EqualFold(u.Hostname(), host)
}

// With is ctx on that client's address.
func With(ctx context.Context, row *Row) context.Context { return context.WithValue(ctx, atKey{}, row) }

// At is the client whose address this request came in on, or nil on ours.
func At(ctx context.Context) *Row {
	row, _ := ctx.Value(atKey{}).(*Row)
	return row
}

// HostelAt is the hostel whose address or app this came in on, "" on ours: whose a person's
// own mail is, such as a password reset.
func HostelAt(ctx context.Context) string {
	if row := At(ctx); row != nil {
		return row.HostelID.Hex()
	}
	return ""
}

// Refusal is the one answer to an account that has nothing to do here. Before the brand is
// live its name is not told to strangers.
func Refusal(row *Row, now time.Time) *httpx.Error {
	name := "this hostel"
	if row.Status(now).State.Shows() && row.Brand.Name != "" {
		name = row.Brand.Name
	}
	return httpx.NewError(http.StatusForbidden, "ACCOUNT_NOT_HERE", "This account is not with "+name+".", nil)
}

// Here is which of an account's hostels it may use on this request: on our own address all
// of them, on a client's only the client's hostel and its branches, and Refusal when it has
// none there. A brand can only take access away.
func (s *Store) Here(ctx context.Context, hostelIDs []string) ([]string, error) {
	row := At(ctx)
	if row == nil {
		return hostelIDs, nil
	}
	family, err := s.family(ctx, row.HostelID)
	if err != nil {
		return nil, err
	}
	here := []string{}
	for _, id := range hostelIDs {
		if family[id] {
			here = append(here, id)
		}
	}
	if len(here) == 0 {
		return nil, Refusal(row, time.Now())
	}
	return here, nil
}

// ErrOursOnly answers what would reach past a client's address: a login or a password
// opens all of a person's hostels.
var ErrOursOnly = httpx.NewError(http.StatusForbidden, "OUR_ADDRESS_ONLY", "You also have a hostel that is not at this address. Please do this on hostelpalika.com.", nil)

// Elsewhere: whether an account also has a hostel this request's address does not open.
// Never on ours.
func (s *Store) Elsewhere(ctx context.Context, hostelIDs []string) (bool, error) {
	here, err := s.Here(ctx, hostelIDs)
	return err == nil && len(here) != len(hostelIDs), err
}

type family struct {
	at  time.Time
	ids map[string]bool
}

// family is a main hostel and its branches. A new branch is let in within the TTL.
func (s *Store) family(ctx context.Context, main bson.ObjectID) (map[string]bool, error) {
	if kept, ok := s.families.Load(main); ok && time.Since(kept.(family).at) < s.TTL {
		return kept.(family).ids, nil
	}
	cur, err := s.db.Collection("hostels").Find(ctx, bson.D{{Key: "parentHostelId", Value: main}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}})
	if err != nil {
		return nil, err
	}
	var branches []struct {
		ID bson.ObjectID `bson:"_id"`
	}
	if err := cur.All(ctx, &branches); err != nil {
		return nil, err
	}
	ids := map[string]bool{main.Hex(): true}
	for _, b := range branches {
		ids[b.ID.Hex()] = true
	}
	s.families.Store(main, family{time.Now(), ids})
	return ids, nil
}
