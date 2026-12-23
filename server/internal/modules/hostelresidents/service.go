// Package hostelresidents is /hostel-admin/residents: the staff's roll, one
// resident's record and contacts, registering, status, leave and fees
// (modules/residents/resident.service.ts and its neighbours). It sits above
// residents, ledger, hostelrooms and bookings so it can use all of them.
package hostelresidents

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/bookings"
	"github.com/softmato/hostelpalika/server/internal/modules/files"
	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/modules/ledger"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

// Service holds what the resident routes share.
type Service struct {
	DB       *mongo.Database
	Cap      *hostelrooms.Capacity
	Notify   *notifications.Service
	Audit    *audit.Log
	Mail     *email.Sender
	Ledger   *ledger.Engine
	Personal *crypto.Personal
	R2       *storage.R2
	Claims   files.Claims
	AppURL   func(path string) string
	// SiteURL is siteUrl(): APP_URL as configured, for the card share link.
	SiteURL  string
	Outbound string
	Config   *platformconfig.Service
	Rooms    *hostelrooms.Service
	Limits   *billing.Limits
	Bookings *bookings.Signed
	// PayMethods is getHostelPayMethods; After is afterResponse (nil runs inline).
	// Ledger2 is getResidentLedger, for staff who may see payments on the scan card.
	Ledger2    Ledger
	PayMethods func(ctx context.Context, hostel bson.ObjectID, amountDue int64) (ordered.Map, error)
	After      func(ctx context.Context, fn func(context.Context) error)
	// ActivationSecret hashes activation codes (ACTIVATION_CODE_SECRET).
	ActivationSecret string
}

// rerr is ResidentServiceError.
func rerr(msg, code string, status int) *httpx.Error { return httpx.NewError(status, code, msg, nil) }

// errChanged: somebody else changed this resident between the read and the write.
func errChanged() error {
	return rerr("This resident was just changed by someone else. Open them again.", "RESIDENT_CHANGED", http.StatusConflict)
}

var errNotFound = func() error { return rerr("Resident was not found.", "RESIDENT_NOT_FOUND", http.StatusNotFound) }

func objectID(v, label string) (bson.ObjectID, error) {
	id, err := bson.ObjectIDFromHex(v)
	if err != nil || len(v) != 24 {
		return id, rerr("Invalid "+label+".", "INVALID_OBJECT_ID", http.StatusUnprocessableEntity)
	}
	return id, nil
}

func now() time.Time { return time.Now().UTC().Truncate(time.Millisecond) }

// Resident is the ResidentRecord this module reads.
type Resident struct {
	ID                   bson.ObjectID `bson:"_id"`
	AdmissionFee         *float64      `bson:"admissionFee"`
	AdmissionFeeDiscount *float64      `bson:"admissionFeeDiscount"`
	BillingCycle         *string       `bson:"billingCycle"`
	BillFrom             *time.Time    `bson:"billFrom"`
	CreatedAt            *time.Time    `bson:"createdAt"`
	// DailyRate is a per-day stay's rupees a night (Phase F); its check-out is LeavingOn.
	DailyRate         *float64       `bson:"dailyRate"`
	DemoDataLabel     string         `bson:"demoDataLabel"`
	DepositAmount     float64        `bson:"depositAmount"`
	DetailsData       *string        `bson:"detailsData"`
	Email             string         `bson:"email"`
	FeeOverrideReason string         `bson:"feeOverrideReason"`
	FirstName         string         `bson:"firstName"`
	Floor             *float64       `bson:"floor"`
	HostelID          bson.ObjectID  `bson:"hostelId"`
	IsDemoData        bool           `bson:"isDemoData"`
	LastMonthCharge   *string        `bson:"lastMonthCharge"`
	LastName          string         `bson:"lastName"`
	LeavingOn         *time.Time     `bson:"leavingOn"`
	LeavingReason     *string        `bson:"leavingReason"`
	MonthlyFee        *float64       `bson:"monthlyFee"`
	MoveInDate        time.Time      `bson:"moveInDate"`
	MoveOutDate       *time.Time     `bson:"moveOutDate"`
	Phone             string         `bson:"phone"`
	PhotoAssetID      *bson.ObjectID `bson:"photoAssetId"`
	ReferralCode      string         `bson:"referralCode"`
	ResidentType      *string        `bson:"residentType"`
	RoomID            *bson.ObjectID `bson:"roomId"`
	RoomNumber        *string        `bson:"roomNumber"`
	RoomType          string         `bson:"roomType"`
	Status            string         `bson:"status"`
	UpdatedAt         *time.Time     `bson:"updatedAt"`
	UserID            *bson.ObjectID `bson:"userId"`
}

func (r *Resident) name() string { return strings.TrimSpace(r.FirstName + " " + r.LastName) }

func (r *Resident) billable() *finance.Billable {
	return &finance.Billable{ID: r.ID, BillingCycle: r.BillingCycle, BillFrom: r.BillFrom, DailyRate: r.DailyRate, MonthlyFee: r.MonthlyFee, MoveInDate: &r.MoveInDate,
		MoveOutDate: r.MoveOutDate, RoomType: &r.RoomType}
}

// PhotoPath is residentPhotoPath.
func PhotoPath(residentID, assetID bson.ObjectID) string {
	return hostelrooms.PhotoPath(residentID, assetID)
}

func isoOrNull(t *time.Time) any {
	if t == nil {
		return nil
	}
	return httpx.ISO(*t)
}

func nullable[T any](p *T) any {
	if p == nil {
		return nil
	}
	return *p
}

func orDefault(p *string, def string) string {
	if p == nil {
		return def
	}
	return *p
}

// rentReader is rentReader: what each resident is billed a month — their special
// fee, else this month's rate card for their room type (the lookup billing uses),
// else nil when the card prices nothing for it. One rate-card read per hostel.
func (s *Service) rentReader(ctx context.Context, rows ...*Resident) (func(*Resident) any, error) {
	period, err := bs.CurrentPeriod(time.Now())
	if err != nil {
		return nil, err
	}
	schedules := map[bson.ObjectID]*finance.Schedule{}
	for _, r := range rows {
		if r.MonthlyFee != nil {
			continue
		}
		if _, done := schedules[r.HostelID]; done {
			continue
		}
		sched, err := finance.EffectiveSchedule(ctx, s.DB, r.HostelID, period)
		if err != nil {
			return nil, err
		}
		schedules[r.HostelID] = sched
	}
	return func(r *Resident) any {
		if r.DailyRate != nil {
			return nil // A per-day stay has no month's rent.
		}
		if r.MonthlyFee != nil {
			return *r.MonthlyFee
		}
		if rate := finance.RateForRoomType(schedules[r.HostelID], r.RoomType); rate != nil && rate.MonthlyAmount != nil {
			return *rate.MonthlyAmount
		}
		return nil
	}, nil
}

// serializeOne is serializeOne: Serialize with the resident's rent read.
func (s *Service) serializeOne(ctx context.Context, r *Resident) (ordered.Map, error) {
	rentOf, err := s.rentReader(ctx, r)
	if err != nil {
		return nil, err
	}
	return Serialize(r, rentOf(r)), nil
}

// Serialize is serializeResident, key for key.
func Serialize(r *Resident, monthlyRent any) ordered.Map {
	day := finance.BillDay(r.billable())
	if day == 0 {
		day = 1
	}
	out := ordered.Map{
		{Key: "admissionFee", Value: nullable(r.AdmissionFee)},
		{Key: "admissionFeeDiscount", Value: zeroIfNil(r.AdmissionFeeDiscount)},
		{Key: "billingCycle", Value: orDefault(r.BillingCycle, "CALENDAR_MONTH")},
		{Key: "billsOn", Value: "Bills on the " + ledger.OrdinalDay(day)},
		{Key: "leavingOn", Value: isoOrNull(r.LeavingOn)},
		{Key: "leavingReason", Value: nullable(r.LeavingReason)},
		{Key: "createdAt", Value: undefinedTime(r.CreatedAt)},
		{Key: "demoDataLabel", Value: r.DemoDataLabel},
		{Key: "depositAmount", Value: r.DepositAmount},
		{Key: "email", Value: r.Email},
		{Key: "firstName", Value: r.FirstName},
		{Key: "hostelId", Value: r.HostelID.Hex()},
		{Key: "id", Value: r.ID.Hex()},
		{Key: "isDemoData", Value: r.IsDemoData},
		{Key: "lastName", Value: r.LastName},
		{Key: "monthlyFee", Value: zeroIfNil(r.MonthlyFee)},
		{Key: "monthlyRent", Value: monthlyRent},
		{Key: "dailyRate", Value: nullable(r.DailyRate)},
	}
	if r.MonthlyFee == nil {
		out = append(out, ordered.Pair{Key: "specialFee", Value: nil})
	} else {
		out = append(out, ordered.Pair{Key: "specialFee", Value: ordered.Map{{Key: "amount", Value: *r.MonthlyFee}, {Key: "reason", Value: r.FeeOverrideReason}}})
	}
	var roomID any
	if r.RoomID != nil {
		roomID = r.RoomID.Hex()
	}
	var photo any
	if r.PhotoAssetID != nil {
		photo = PhotoPath(r.ID, *r.PhotoAssetID)
	}
	out = append(out,
		ordered.Pair{Key: "floor", Value: nullable(r.Floor)},
		ordered.Pair{Key: "roomId", Value: roomID},
		ordered.Pair{Key: "roomNumber", Value: nullable(r.RoomNumber)},
		ordered.Pair{Key: "moveOutDate", Value: isoOrNull(r.MoveOutDate)},
		ordered.Pair{Key: "moveInDate", Value: httpx.ISO(r.MoveInDate)},
		ordered.Pair{Key: "phone", Value: r.Phone},
		ordered.Pair{Key: "photo", Value: photo},
		ordered.Pair{Key: "referralCode", Value: r.ReferralCode},
		ordered.Pair{Key: "residentType", Value: orDefault(r.ResidentType, "STUDENT")},
		ordered.Pair{Key: "roomType", Value: r.RoomType},
		ordered.Pair{Key: "status", Value: r.Status},
		ordered.Pair{Key: "updatedAt", Value: undefinedTime(r.UpdatedAt)},
	)
	if r.UserID != nil {
		out = append(out, ordered.Pair{Key: "userId", Value: r.UserID.Hex()})
	}
	return out
}

func zeroIfNil(p *float64) float64 {
	if p == nil {
		return 0
	}
	return *p
}

func undefinedTime(t *time.Time) any {
	if t == nil {
		return ordered.Undefined
	}
	return httpx.ISO(*t)
}

// Account is a resident's sign-in as the roll shows it.
type Account struct {
	Email string  `json:"email"`
	Image *string `json:"image"`
	Name  string  `json:"name"`
	// SignedIn is false until their first sign-in: the proof the login email is right.
	SignedIn bool `json:"signedIn"`
	// cardPhoto is the photo on their own ID card. A resident registered off
	// that card (scan / typed ID) has no form photo, and a Google sign-in's
	// image is only a letter: the card photo is their face on the roll.
	cardPhoto *bson.ObjectID
}

// accounts is findResidentAccounts.
func (s *Service) accounts(ctx context.Context, rows []Resident) (map[bson.ObjectID]*Account, error) {
	ids := bson.A{}
	for _, r := range rows {
		if r.UserID != nil {
			ids = append(ids, *r.UserID)
		}
	}
	out := map[bson.ObjectID]*Account{}
	if len(ids) == 0 {
		return out, nil
	}
	cur, err := s.DB.Collection("users").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetProjection(bson.D{{Key: "email", Value: 1}, {Key: "image", Value: 1}, {Key: "lastLoginAt", Value: 1}, {Key: "name", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var users []struct {
		ID        bson.ObjectID `bson:"_id"`
		Email     string        `bson:"email"`
		Image     *string       `bson:"image"`
		LastLogin *time.Time    `bson:"lastLoginAt"`
		Name      string        `bson:"name"`
	}
	if err := cur.All(ctx, &users); err != nil {
		return nil, err
	}
	// lastLoginAt was once only stamped by password sign-in; a session row counts too.
	var opened []bson.ObjectID
	res := s.DB.Collection("sessions").Distinct(ctx, "userId", bson.D{{Key: "userId", Value: bson.D{{Key: "$in", Value: ids}}}})
	if err := res.Decode(&opened); err != nil {
		return nil, err
	}
	seen := map[bson.ObjectID]bool{}
	for _, id := range opened {
		seen[id] = true
	}
	cards, err := s.cardPhotos(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, u := range users {
		out[u.ID] = &Account{u.Email, u.Image, u.Name, u.LastLogin != nil || seen[u.ID], cards[u.ID]}
	}
	return out, nil
}

// cardPhotos maps each user to the photo on their finished ID card.
func (s *Service) cardPhotos(ctx context.Context, ids bson.A) (map[bson.ObjectID]*bson.ObjectID, error) {
	cur, err := s.DB.Collection("userresidentprofiles").Find(ctx, bson.D{{Key: "userId", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}},
		{Key: "completedAt", Value: bson.D{{Key: "$ne", Value: nil}}}, {Key: "photoAssetId", Value: bson.D{{Key: "$ne", Value: nil}}}},
		options.Find().SetProjection(bson.D{{Key: "userId", Value: 1}, {Key: "photoAssetId", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		UserID  bson.ObjectID `bson:"userId"`
		PhotoID bson.ObjectID `bson:"photoAssetId"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := make(map[bson.ObjectID]*bson.ObjectID, len(rows))
	for i := range rows {
		out[rows[i].UserID] = &rows[i].PhotoID
	}
	return out, nil
}

func withAccount(m ordered.Map, r *Resident, accts map[bson.ObjectID]*Account) ordered.Map {
	var a any
	if r.UserID != nil {
		if acc, ok := accts[*r.UserID]; ok {
			a = acc
			if r.PhotoAssetID == nil && acc.cardPhoto != nil {
				m = m.Set("photo", PhotoPath(r.ID, *acc.cardPhoto))
			}
		}
	}
	return append(m, ordered.Pair{Key: "account", Value: a})
}

// find is findResidentForPrincipal: outside the caller's hostels it is a 404.
func (s *Service) find(ctx context.Context, id string, p *authz.Principal, requested string) (*Resident, error) {
	rid, err := objectID(id, "resident id")
	if err != nil {
		return nil, err
	}
	scope, err := hostelrooms.ScopeFilter(p, requested)
	if err != nil {
		return nil, err
	}
	var r Resident
	err = s.DB.Collection("residents").FindOne(ctx, bson.D{{Key: "_id", Value: rid}, {Key: "isDeleted", Value: false}, scope}).Decode(&r)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, errNotFound()
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

// audit is auditResidentAction.
func (s *Service) auditResident(ctx context.Context, p *authz.Principal, hostel, resident bson.ObjectID, action string, meta bson.D) error {
	return s.Audit.Write(ctx, audit.Entry{ActorID: hostelrooms.UserID(p), HostelID: hostel, Action: action, EntityType: "Resident", EntityID: resident.Hex(), Metadata: meta})
}

func normalizedEmail(e string) string { return strings.ToLower(strings.TrimSpace(e)) }
