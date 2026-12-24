package nativebrand

import (
	"context"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// clientPage is isClientPage (apps/web/src/lib/route-access.ts): the pages that exist on a
// client's own address. TestClientPages holds the two together.
var clientPage = regexp.MustCompile(`^/(?:(?:` + clientScreens + `)$|(?:hostel-admin|resident|guardian|cook|get-app|app|[^/]+/admin|api/v1/email-preferences)(?:/|$))`)

const clientScreens = `arrive|leave|login|reset-password|unlock|verify-email|cook-invite|guardian-invite|resident-activation|cancel-deletion|account/privacy|email-preferences|verify-receipt|checkout/return|(?:join|join/apply|pay|resident-id)/[^/]+`

// Origin is where the person asking is: the client's address this request came in on, else
// ours. For whatever sends them back to the page they are on, such as a payment.
func Origin(ctx context.Context, ours string) string {
	if row := At(ctx); row != nil {
		return "https://" + row.Web.Host
	}
	return ours
}

// Opens is whether the client's address was seen to answer: a new one waits for its DNS record
// and certificate, and until then its links stay on ours.
func (r *Row) Opens() bool { return r.Web.Host != "" && r.Web.Status == "ACTIVE" }

// Site is where links about a hostel open: the client's address while the brand shows and the
// address works, or when it was asked for from there; else ours. Without a brand it is always ours.
func (s *Store) Site(ctx context.Context, hostelID, ours string) string {
	if s == nil || s.db == nil || hostelID == "" {
		return ours
	}
	asked := At(ctx)
	rows, err := s.All(ctx)
	if err != nil {
		slog.WarnContext(ctx, "native brands: link kept on our address", "err", err)
	}
	for _, r := range rows {
		if r.Web.Host == "" || !(asked != nil && asked.HostelID == r.HostelID || r.Opens() && r.Status(time.Now()).State.Shows()) {
			continue
		}
		family, err := s.family(ctx, r.HostelID)
		if err != nil {
			slog.WarnContext(ctx, "native brands: link kept on our address", "err", err)
		}
		if family[hostelID] {
			return "https://" + r.Web.Host
		}
	}
	return ours
}

// SiteOf is Site for an id as the database has it.
func (s *Store) SiteOf(ctx context.Context, hostelID bson.ObjectID, ours string) string {
	return s.Site(ctx, hostelID.Hex(), ours)
}

// Client is the client whose brand a hostel's own mail wears, while it shows, or nil.
func (s *Store) Client(ctx context.Context, hostelID string) (*Row, error) {
	rows, err := s.All(ctx)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if !r.Status(time.Now()).State.Shows() {
			continue
		}
		family, err := s.family(ctx, r.HostelID)
		if err != nil {
			return nil, err
		}
		if family[hostelID] {
			return r, nil
		}
	}
	return nil, nil
}

// Covers is whether a hostel is this client's, or one of its branches.
func (s *Store) Covers(ctx context.Context, r *Row, hostelID string) (bool, error) {
	family, err := s.family(ctx, r.HostelID)
	return family[hostelID], err
}

// Route is whose domain a mail leaves from.
type Route string

const (
	Ours   Route = "OURS"
	Theirs Route = "THEIRS"
	Hold   Route = "HOLD"
)

// Route decides it for a hostel's own mail (§7). Once a client's domain stops working, only a
// mail somebody is locked out or in danger without goes, from ours; the rest waits. One that
// never worked yet holds nothing: its mail goes from ours. TS: mailRoute.
func (m Mail) Route(urgent bool) Route {
	switch {
	case m.Domain != "" && m.Status == "ACTIVE":
		return Theirs
	case m.Domain != "" && m.Status == "BROKEN" && !urgent:
		return Hold
	}
	return Ours
}

// Relink turns the links to our site in a text into links to the client's, where the client
// has that page. Our own pages, such as the plans, stay on ours.
func Relink(text, ours, site string) string {
	if ours == "" || site == "" || site == ours {
		return text
	}
	var out strings.Builder
	for {
		i := strings.Index(text, ours+"/")
		if i < 0 {
			out.WriteString(text)
			return out.String()
		}
		out.WriteString(text[:i])
		text = text[i+len(ours):]
		path := text
		if end := strings.IndexAny(path, "\"'<> \t\r\n?#&)"); end >= 0 {
			path = path[:end]
		}
		if clientPage.MatchString(path) {
			out.WriteString(site)
		} else {
			out.WriteString(ours)
		}
	}
}
