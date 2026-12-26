// Package nativebrand is Native Branding's record as every other module reads it
// (docs/NATIVE_BRANDING.md): whose brand it is, whether it shows right now, and its colours.
package nativebrand

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

// Collection is NativeBrandModel's; packages/db/src/models/NativeBrand.ts describes the row.
const Collection = "nativebrands"

// Row is the part of a brand the servers act on.
type Row struct {
	ID       bson.ObjectID `bson:"_id"`
	HostelID bson.ObjectID `bson:"hostelId"` // the main hostel; its branches are covered
	Slug     string        `bson:"slug"`
	Stage    State         `bson:"stage"`
	Period   struct {
		Cycle *string    `bson:"cycle"`
		Start *time.Time `bson:"start"`
		End   *time.Time `bson:"end"`
		PayBy *time.Time `bson:"payBy"` // the first one goes live before it is paid
	} `bson:"period"`
	// Testing is when its testers may try it. No end: for as long as it is in Preview.
	Testing struct {
		Start *time.Time `bson:"start"`
		End   *time.Time `bson:"end"`
	} `bson:"testing"`
	ApprovedAt *time.Time        `bson:"approvedAt"` // the owner tried it, and it is right
	OffAt      *time.Time        `bson:"offAt"`
	OpenAt     *time.Time        `bson:"openAt"`     // everybody has it since, free, while it waits to go live
	Price      plans.NativePrice `bson:"price"`      // what this client agreed
	SetupFirst *int64            `bson:"setupFirst"` // of the setup, before the work starts. Nil: half
	Ours       *bool             `bson:"ours"`       // the price has a name under ours in it. Nil: from before it was kept
	// Parts are what its package has beside the web portal (plans.NativeParts). Nil: sold
	// before packages, so all of them.
	Parts []string `bson:"parts"`
	Brand struct {
		Color        string         `bson:"color"`
		IconAssetID  *bson.ObjectID `bson:"iconAssetId"`
		IconURL      string         `bson:"iconUrl"`
		LogoAssetID  *bson.ObjectID `bson:"logoAssetId"`
		LogoURL      string         `bson:"logoUrl"`
		Name         string         `bson:"name"`
		ShortName    string         `bson:"shortName"`
		SupportEmail string         `bson:"supportEmail"`
		SupportPhone string         `bson:"supportPhone"`
	} `bson:"brand"`
	Web struct {
		Host   string `bson:"host"`
		Status string `bson:"status"` // ACTIVE once the address answered as ours
	} `bson:"web"`
	Mail    Mail `bson:"mail"`
	Android struct {
		Certificates []string `bson:"certificates"` // SHA-256 of what the app is signed with
		Package      string   `bson:"package"`
		StoreURL     string   `bson:"storeUrl"`
	} `bson:"android"`
	IOS struct {
		BundleID string `bson:"bundleId"`
		StoreURL string `bson:"storeUrl"`
	} `bson:"ios"`
	Testers   []bson.ObjectID `bson:"testers"`
	ToldParts []string        `bson:"toldParts"` // the parts there were when this client last heard what can be added
}

// NewParts are the ones that came since, and that it does not have.
func (r *Row) NewParts() (fresh []string) {
	for _, x := range plans.NativeParts {
		if !r.Has(x) && !plans.HasNativePart(r.ToldParts, x) {
			fresh = append(fresh, x)
		}
	}
	return fresh
}

// Has: whether this client's package has a part.
func (r *Row) Has(part string) bool { return plans.HasNativePart(r.Parts, part) }

// First is how much of the setup this client pays before the work starts.
func (r *Row) First() int64 { return r.Price.First(r.SetupFirst) }

// NextSetup is the next bill of the setup, after `billed` of it: the first part, and then the
// rest. With no first part, all of it once they have tried it.
func (r *Row) NextSetup(billed int64) int64 {
	if billed > 0 || (r.Stage != Setup && r.First() == 0) {
		return r.Price.Setup - billed
	}
	return r.First()
}

// Mail is the domain this client's mail is sent from, and how far it is in Resend.
type Mail struct {
	Domain   string       `bson:"domain"`
	ResendID string       `bson:"resendId"`
	Status   string       `bson:"status"` // PENDING, ACTIVE, or BROKEN: it was active and stopped passing
	Records  []MailRecord `bson:"records"`
}

// MailRecord is a DNS record the client copies, named as Resend names it.
type MailRecord struct {
	Name     string `bson:"name" json:"name"`
	OK       bool   `bson:"ok" json:"ok"`
	Priority int    `bson:"priority" json:"priority"`
	Type     string `bson:"type" json:"type"`
	Value    string `bson:"value" json:"value"`
}

// Status is StatusOf for this row. Safe on nil: no row is Setup, which shows nothing.
func (r *Row) Status(now time.Time) Status {
	if r == nil {
		return Status{State: Setup}
	}
	return StatusOf(Term{Stage: r.Stage, End: r.Period.End, PayBy: r.Period.PayBy, OffAt: r.OffAt, Open: r.OpenAt != nil}, now)
}

// ShowsTo: whether this reader sees the brand. Everyone while it is live or in grace, only
// the listed testers in Preview, until their days are over. A zero reader is a stranger.
func (r *Row) ShowsTo(reader bson.ObjectID, now time.Time) bool {
	state := r.Status(now).State
	if state != Preview {
		return state.Shows()
	}
	if r.TestOver(now) {
		return false
	}
	for _, id := range r.Testers {
		if id == reader && !reader.IsZero() {
			return true
		}
	}
	return false
}

// TestOver: the days to try it have passed, and it waits for the rest of the setup.
func (r *Row) TestOver(now time.Time) bool {
	return r.Stage == Preview && r.Testing.End != nil && now.After(*r.Testing.End)
}

// Works: what people open on the day we put it live is there. The address always, and the mail
// domain and the app in the store when its package has them.
func (r *Row) Works() bool {
	return r.Web.Host != "" && r.Web.Status == "ACTIVE" && (!r.Has(plans.NativeMail) || r.Mail.Status == "ACTIVE") && (!r.Has(plans.NativeAndroid) || r.Android.StoreURL != "")
}

// TTL is how long another process may keep an old answer after a change here. With the
// answer's own 30 s in browsers, Off shows everywhere within a minute.
const TTL = 30 * time.Second

// Store keeps every row in memory, so asking "whose address is this?" on each request
// costs nothing.
//
// ponytail: it reads the whole collection. One row per paying client, so hundreds are
// fine; look rows up by key if there are ever thousands.
type Store struct {
	// TTL 0 reads every time (tests).
	TTL time.Duration

	db   *mongo.Database
	mu   sync.Mutex
	at   time.Time
	rows []*Row
	err  error // the first read has not worked yet

	families sync.Map // main hostel → family
}

var stores sync.Map // *mongo.Database → *Store

// For is the one store of a database, so a change made by one module is seen by all.
func For(db *mongo.Database) *Store {
	s, _ := stores.LoadOrStore(db, &Store{TTL: TTL, db: db})
	return s.(*Store)
}

// Forget drops what is remembered; every write to the collection calls it.
func (s *Store) Forget() {
	s.mu.Lock()
	s.at = time.Time{}
	s.families.Clear()
	s.mu.Unlock()
}

// All is every row. A failed read answers with the last good one: a database blip must
// not take a client's name off their portal.
func (s *Store) All(ctx context.Context) ([]*Row, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.at.IsZero() && time.Since(s.at) < s.TTL {
		return s.rows, s.err
	}
	// Not the caller's: a browser that hangs up must not fail everyone waiting here.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	rows := []*Row{}
	cur, err := s.db.Collection(Collection).Find(ctx, bson.D{})
	if err == nil {
		err = cur.All(ctx, &rows)
	}
	if err != nil {
		if s.rows == nil {
			// Tried again in two seconds, not by each waiting request in its turn.
			s.at, s.err = time.Now().Add(2*time.Second-s.TTL), err
			return nil, err
		}
		slog.WarnContext(ctx, "native brands: kept the last good read", "err", err)
		s.at = time.Now()
		return s.rows, nil
	}
	s.rows, s.at, s.err = rows, time.Now(), nil
	return rows, nil
}

func (s *Store) find(ctx context.Context, match func(*Row) bool) (*Row, error) {
	rows, err := s.All(ctx)
	for _, r := range rows {
		if match(r) {
			return r, nil
		}
	}
	return nil, err
}

// ByHostel is a main hostel's brand, or nil.
func (s *Store) ByHostel(ctx context.Context, main bson.ObjectID) (*Row, error) {
	return s.find(ctx, func(r *Row) bool { return r.HostelID == main })
}

// ByHost is the brand at a web address, or nil. The port and letter case do not matter.
func (s *Store) ByHost(ctx context.Context, host string) (*Row, error) {
	host = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	if i := strings.LastIndexByte(host, ':'); i >= 0 {
		host = host[:i]
	}
	if host == "" {
		return nil, nil
	}
	return s.find(ctx, func(r *Row) bool { return r.Web.Host == host })
}

// ByApp is the brand of an installed app, by its Android package or iPhone bundle id, or nil.
func (s *Store) ByApp(ctx context.Context, id string) (*Row, error) {
	if id == "" {
		return nil, nil
	}
	return s.find(ctx, func(r *Row) bool { return r.Android.Package == id || r.IOS.BundleID == id })
}
