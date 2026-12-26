package billing

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Native Branding's money (docs/NATIVE_BRANDING.md §4). Its bills sit on the main hostel's
// account beside the plan's and never move the plan. TS's copy is
// modules/native-brand/native-billing.service.ts.

const (
	nativePlanID     = "native-branding"
	nativeRaiseAhead = 7 // days before the end that the next bill is raised
)

var (
	errNoNative       = payErr(404, "NATIVE_BRAND_NOT_FOUND", "This hostel does not have Native Branding.")
	errNativeUnsigned = payErr(409, "SIGN_FIRST", "Sign the agreement first.")
	errNativeOff      = payErr(409, "NATIVE_BRANDING_OFF", "Native Branding is switched off by our team. Contact us before paying.")
)

// NativeList is Native Branding's list price; a client's own is on its brand.
func (s *Service) NativeList(ctx context.Context) (plans.NativeList, error) {
	c, err := s.catalog(ctx)
	return c.Native, err
}

// nativeBrand reads the brand itself, not what is remembered: money is decided on it.
func (s *Service) nativeBrand(ctx context.Context, main bson.ObjectID) (*nativebrand.Row, error) {
	var row nativebrand.Row
	err := s.DB.Collection(nativebrand.Collection).FindOne(ctx, bson.D{{Key: "hostelId", Value: main}}).Decode(&row)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, errNoNative
	}
	return &row, err
}

func (s *Service) oneInvoice(ctx context.Context, filter bson.D) (*planInvoice, error) {
	var inv planInvoice
	err := s.DB.Collection("subscriptioninvoices").FindOne(ctx, filter, options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: -1}})).Decode(&inv)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	return &inv, err
}

func (s *Service) openNative(ctx context.Context, main bson.ObjectID, kind string) (*planInvoice, error) {
	return s.oneInvoice(ctx, bson.D{{Key: "hostelId", Value: main}, {Key: "kind", Value: kind}, {Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"OPEN", "PARTIAL"}}}}})
}

// nativeSetup is how much of the setup fee was billed, and how much of that is paid.
func (s *Service) nativeSetup(ctx context.Context, main bson.ObjectID) (billed, paid int64, err error) {
	cur, err := s.DB.Collection("subscriptioninvoices").Find(ctx, bson.D{{Key: "hostelId", Value: main}, {Key: "kind", Value: plans.KindNativeSetup}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}}})
	if err != nil {
		return 0, 0, err
	}
	var rows []planInvoice
	if err := cur.All(ctx, &rows); err != nil {
		return 0, 0, err
	}
	for _, r := range rows {
		billed += r.Amount
		if r.Status == "PAID" {
			paid += r.Amount
		}
	}
	return billed, paid, nil
}

// NativeOpen is an unpaid bill as the owner sees it.
type NativeOpen struct {
	NativeBillOut
	AmountDue int64 `json:"amountDue"`
	InReview  bool  `json:"inReview"` // proof of a payment is with us
}

// NativeMoney is where one client stands with us.
type NativeMoney struct {
	Open        []NativeOpen
	Paid        []NativePaid // newest first
	SetupBilled int64
	SetupPaid   int64
}

// NativePaid is a payment that came in, with the bill it was for.
type NativePaid struct {
	Amount        int64  `json:"amount"`
	Cycle         string `json:"cycle"`
	InvoiceNumber string `json:"invoiceNumber"`
	Kind          string `json:"kind"`
	PaidAt        any    `json:"paidAt"`
	ReceiptNumber string `json:"receiptNumber"`
}

func (s *Service) nativePaid(ctx context.Context, main bson.ObjectID) ([]NativePaid, error) {
	out := []NativePaid{}
	cur, err := s.DB.Collection("subscriptioninvoices").Find(ctx, bson.D{{Key: "hostelId", Value: main}, isNative})
	if err != nil {
		return nil, err
	}
	var bills []planInvoice
	if err := cur.All(ctx, &bills); err != nil || len(bills) == 0 {
		return out, err
	}
	of, ids := map[bson.ObjectID]planInvoice{}, bson.A{}
	for _, b := range bills {
		of[b.ID], ids = b, append(ids, b.ID)
	}
	if cur, err = s.DB.Collection("subscriptionpayments").Find(ctx, bson.D{{Key: "invoiceId", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "status", Value: "SETTLED"}}, options.Find().SetSort(bson.D{{Key: "settledAt", Value: -1}})); err != nil {
		return nil, err
	}
	var pays []struct {
		Amount        float64       `bson:"amount"`
		InvoiceID     bson.ObjectID `bson:"invoiceId"`
		ReceiptNumber string        `bson:"receiptNumber"`
		SettledAt     *time.Time    `bson:"settledAt"`
	}
	if err := cur.All(ctx, &pays); err != nil {
		return nil, err
	}
	for _, p := range pays {
		b := of[p.InvoiceID]
		out = append(out, NativePaid{int64(p.Amount), b.Cycle, b.InvoiceNumber, b.Kind, iso(p.SettledAt), p.ReceiptNumber})
	}
	return out, nil
}

func (s *Service) NativeMoney(ctx context.Context, main bson.ObjectID) (NativeMoney, error) {
	m := NativeMoney{Open: []NativeOpen{}}
	billed, paid, err := s.nativeSetup(ctx, main)
	if err != nil {
		return m, err
	}
	m.SetupBilled, m.SetupPaid = billed, paid
	if m.Paid, err = s.nativePaid(ctx, main); err != nil {
		return m, err
	}
	for _, kind := range []string{plans.KindNativeSetup, plans.KindNative} {
		inv, err := s.openNative(ctx, main, kind)
		if err != nil || inv == nil {
			if err != nil {
				return m, err
			}
			continue
		}
		left, err := s.outstanding(ctx, inv)
		if err != nil {
			return m, err
		}
		n, err := s.DB.Collection("subscriptionpayments").CountDocuments(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}, {Key: "status", Value: "IN_REVIEW"}})
		if err != nil {
			return m, err
		}
		m.Open = append(m.Open, NativeOpen{NativeBillView(inv), left, n > 0})
	}
	return m, nil
}

// NativeBill is what to bill one client for.
type NativeBill struct {
	Setup bool        // the first part of the setup fee, then the rest
	Cycle plans.Cycle // else one period of this length
}

// RaiseNativeBill raises one bill at the price this client agreed. One of each kind is
// open at a time: asking again answers with it. Another length, or a price that has changed
// since, replaces it while nothing has been paid on it. The first period is billed on the
// go-live day, and not before.
func (s *Service) RaiseNativeBill(ctx context.Context, hostelID bson.ObjectID, b NativeBill, actor *bson.ObjectID, now time.Time) (*planInvoice, error) {
	main, err := BillingHostelID(ctx, s.DB, hostelID)
	if err != nil {
		return nil, err
	}
	brand, err := s.nativeBrand(ctx, main)
	if err != nil {
		return nil, err
	}
	f := invoiceFields{Cycle: string(plans.Monthly), CycleMonths: 1, DeferDocument: true, IssuedAt: now, Kind: plans.KindNativeSetup, PlanID: nativePlanID, PlanName: "Native Branding setup", Source: "PUBLIC"}
	if !b.Setup {
		f.Cycle, f.CycleMonths, f.Kind, f.PlanName = string(b.Cycle), plans.CycleMonths(b.Cycle), plans.KindNative, "Native Branding"
	}
	open, err := s.openNative(ctx, main, f.Kind)
	if err != nil {
		return nil, err
	}
	var nothingLeft error // what it answers when there is nothing to bill
	if b.Setup {
		billed, _, err := s.nativeSetup(ctx, main)
		if err != nil {
			return nil, err
		}
		if open != nil {
			billed -= open.Amount // what it would ask if it were made today
		}
		f.Amount = brand.NextSetup(billed)
		if open != nil && open.Amount == f.Amount {
			return open, nil
		}
		nothingLeft = payErr(409, "NATIVE_SETUP_BILLED", "The whole setup fee is already billed.")
		if billed == 0 {
			nothingLeft = payErr(409, "NATIVE_SETUP_LATER", "Nothing is paid before the work starts. The setup is billed after they have tried it.")
		}
	} else {
		f.Amount = brand.Price.For(b.Cycle)
		if open != nil && open.Cycle == f.Cycle && open.Amount == f.Amount {
			return open, nil
		}
		if brand.OffAt != nil {
			return nil, errNativeOff
		}
		if f.Amount <= 0 {
			return nil, payErr(422, "NATIVE_PRICE_MISSING", "Choose monthly, half-yearly or yearly.")
		}
		if brand.Stage != nativebrand.Live || brand.Period.End == nil {
			return nil, payErr(409, "NATIVE_NOT_LIVE", "The first period is billed on the day it goes live.")
		}
		start, stop, err := nextNative(brand, now, f.CycleMonths)
		if err != nil {
			return nil, err
		}
		f.PeriodStart, f.PeriodEnd = &start, &stop
		if due := lastDayOf(brand); due.After(now) {
			f.DueAt = due
		}
	}
	if open != nil {
		if err := s.voidUnpaid(ctx, open, actor, now); err != nil {
			return nil, err
		}
	}
	if f.Amount <= 0 {
		return nil, nothingLeft
	}
	sub, err := s.subscription(ctx, main, "PUBLIC", nil)
	if err != nil {
		return nil, err
	}
	_, _, name, err := s.billingContact(ctx, main)
	if err != nil {
		return nil, err
	}
	inv, err := s.insertInvoice(ctx, sub, f, name)
	if mongo.IsDuplicateKeyError(err) {
		// Two presses at once: the index keeps one open bill of a kind, and both get it.
		if open, oerr := s.openNative(ctx, main, f.Kind); oerr != nil || open != nil {
			return open, oerr
		}
	}
	if err != nil {
		return nil, err
	}
	if inv, err = s.ensureRaised(ctx, inv, false); err != nil {
		return nil, err
	}
	entry := audit.Entry{Action: "NATIVE_BILL_ISSUED", ActorType: "SYSTEM", EntityID: inv.ID.Hex(), EntityType: "SubscriptionInvoice", HostelID: main,
		Metadata: bson.D{{Key: "amount", Value: inv.Amount}, {Key: "cycle", Value: inv.Cycle}, {Key: "invoiceNumber", Value: inv.InvoiceNumber}, {Key: "kind", Value: inv.Kind}}}
	if actor != nil {
		entry.ActorID, entry.ActorType = *actor, "USER"
	}
	return inv, s.Audit.Write(ctx, entry)
}

// lastDayOf is when a brand's next payment is due: the first period's own day, or the end of
// the one that runs.
func lastDayOf(brand *nativebrand.Row) *time.Time {
	if brand.Period.PayBy != nil {
		return brand.Period.PayBy
	}
	return brand.Period.End
}

// nextNative is the period a payment on this day buys. The first one runs already since the
// go-live day, whichever length is paid; paid too late, it starts that day.
func nextNative(brand *nativebrand.Row, paidAt time.Time, months int) (start, end time.Time, err error) {
	by := brand.Period.PayBy
	if by == nil {
		return nativebrand.NextPeriod(brand.Period.End, paidAt, months)
	}
	start = paidAt
	if brand.Period.Start != nil && !paidAt.After(*by) {
		start = *brand.Period.Start
	}
	end, err = bs.MonthsEnd(start, months)
	return start, end, err
}

// RepriceNative makes a client's open bills again at the prices agreed now. One that needs no
// change, or that money is on its way for, stays: so it also runs when they are switched on
// again and every morning (NativeRenewals), when that money may have turned out not to be.
func (s *Service) RepriceNative(ctx context.Context, main bson.ObjectID, actor *bson.ObjectID, now time.Time) error {
	for _, kind := range []string{plans.KindNativeSetup, plans.KindNative} {
		open, err := s.openNative(ctx, main, kind)
		if err == nil && open != nil {
			_, err = s.RaiseNativeBill(ctx, main, NativeBill{Cycle: plans.Cycle(open.Cycle), Setup: kind == plans.KindNativeSetup}, actor, now)
		}
		var refused *httpx.Error
		if err != nil && !(errors.As(err, &refused) && refused.Status == 409) {
			return err
		}
	}
	return nil
}

// payableNative is an open Native Branding bill of this hostel, by its number.
func (s *Service) payableNative(ctx context.Context, hostelID bson.ObjectID, number string) (*planInvoice, error) {
	main, err := BillingHostelID(ctx, s.DB, hostelID)
	if err != nil {
		return nil, err
	}
	inv, err := s.oneInvoice(ctx, bson.D{{Key: "hostelId", Value: main}, {Key: "invoiceNumber", Value: number}, {Key: "kind", Value: bson.D{{Key: "$in", Value: bson.A{plans.KindNative, plans.KindNativeSetup}}}},
		{Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"OPEN", "PARTIAL"}}}}})
	if err != nil {
		return nil, err
	}
	if inv == nil {
		return nil, payErr(409, "NO_OPEN_INVOICE", "There is no outstanding invoice to pay.")
	}
	brand, err := s.nativeBrand(ctx, main)
	if err != nil {
		return nil, err
	}
	if inv.Kind == plans.KindNative && brand.OffAt != nil {
		return nil, errNativeOff
	}
	if inv.Kind == plans.KindNativeSetup {
		if signed, err := s.NativeSigned(ctx, main); err != nil {
			return nil, err
		} else if !signed {
			return nil, errNativeUnsigned
		}
	}
	return inv, nil
}

// NativeSigned: the owner agreed to the package and the prices as they are now.
func (s *Service) NativeSigned(ctx context.Context, main bson.ObjectID) (bool, error) {
	n, err := s.DB.Collection(nativebrand.Collection).CountDocuments(ctx, bson.D{{Key: "hostelId", Value: main}, {Key: "agreement.signedAt", Value: bson.D{{Key: "$type", Value: "date"}}}})
	return n > 0, err
}

func (s *Service) setNativePeriod(ctx context.Context, brand *nativebrand.Row, bills []bson.ObjectID, cycle string, start, end time.Time, payBy *time.Time, now time.Time) error {
	if _, err := s.DB.Collection(nativebrand.Collection).UpdateOne(ctx, bson.D{{Key: "_id", Value: brand.ID}}, bson.D{{Key: "$set", Value: bson.D{{Key: "stage", Value: nativebrand.Live},
		{Key: "period", Value: bson.D{{Key: "cycle", Value: cycle}, {Key: "start", Value: start}, {Key: "end", Value: end}, {Key: "payBy", Value: payBy}}}, {Key: "updatedAt", Value: now}}}}); err != nil || len(bills) == 0 {
		return err
	}
	// The bill says the days it really bought: paid after Off, they moved.
	_, err := s.DB.Collection("subscriptioninvoices").UpdateMany(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: bills}}}}, bson.D{{Key: "$set", Value: bson.D{{Key: "periodStart", Value: start}, {Key: "periodEnd", Value: end}}}})
	return err
}

// startNative gives a brand the period this bill paid for. It runs inside the settling
// transaction, so money and dates land together. Proof sent in grace counts from the day
// it was sent, not the day we checked it.
func (s *Service) startNative(ctx context.Context, inv *planInvoice, claimed *time.Time, now time.Time) error {
	if inv.Kind != plans.KindNative {
		return nil
	}
	brand, err := s.nativeBrand(ctx, inv.HostelID)
	if errors.Is(err, errNoNative) || (err == nil && (brand.Stage != nativebrand.Live || brand.Period.End == nil)) {
		return nil
	}
	if err != nil {
		return err
	}
	paidAt := now
	if last := brand.Status(now).GraceUntil; claimed != nil && !claimed.After(*last) {
		paidAt = *claimed
	}
	start, end, err := nextNative(brand, paidAt, max(1, inv.CycleMonths))
	if err != nil {
		return err
	}
	return s.setNativePeriod(ctx, brand, []bson.ObjectID{inv.ID}, inv.Cycle, start, end, nil, now)
}

// NativeGoLive starts the first period today and bills it, to be paid within PayDays. The
// setup must be paid first; free is our own demo or a gift, and names the period's length.
func (s *Service) NativeGoLive(ctx context.Context, main bson.ObjectID, free plans.Cycle, now time.Time) error {
	brand, err := s.nativeBrand(ctx, main)
	if err != nil {
		return err
	}
	switch {
	case brand.Stage == nativebrand.Live:
		return payErr(409, "NATIVE_ALREADY_LIVE", "This brand is already live.")
	case brand.Brand.Name == "":
		return payErr(422, "NATIVE_NAME_MISSING", "Fill in the brand's name first.")
	}
	cycle := free
	var payBy *time.Time
	if free != "" {
		if open, err := s.openNative(ctx, main, plans.KindNativeSetup); err != nil {
			return err
		} else if open != nil {
			if err := s.voidUnpaid(ctx, open, nil, now); err != nil {
				return err
			}
		}
	} else {
		_, paid, err := s.nativeSetup(ctx, main)
		if err != nil {
			return err
		}
		if paid < brand.Price.Setup {
			return payErr(409, "NATIVE_SETUP_UNPAID", "The setup fee is not fully paid yet.")
		}
		// Nobody pays a period for an app they do not have.
		if brand.Has(plans.NativeAndroid) && brand.Android.StoreURL == "" {
			return payErr(409, "NATIVE_APP_NOT_OUT", "Their app is not on Google Play yet. Paste its link under App first. Until then you can open the portal to everybody, free of charge.")
		}
		cycle = plans.Monthly
		if brand.Period.Cycle != nil {
			cycle = plans.Cycle(*brand.Period.Cycle)
		}
		by := bs.DayEnd(now, nativebrand.PayDays)
		payBy = &by
	}
	end, err := bs.MonthsEnd(now, plans.CycleMonths(cycle))
	if err != nil {
		return err
	}
	if err := s.setNativePeriod(ctx, brand, nil, string(cycle), now, end, payBy, now); err != nil {
		return err
	}
	nativebrand.For(s.DB).Forget()
	if payBy != nil {
		// Live already: a bill that could not be made now is made by the morning job.
		if _, err := s.RaiseNativeBill(ctx, main, NativeBill{Cycle: cycle}, nil, now); err != nil {
			slog.ErrorContext(ctx, "native_first_bill_failed", "hostelId", main.Hex(), "err", err)
		}
	}
	return nil
}

// What happened to a client, for NativeNews.
const (
	NativeHalfPaid   = "HALF_PAID"  // the first part of the setup: the work starts
	NativeRestDue    = "REST_DUE"   // approved, or the days to test are over
	NativeSetupPaid  = "SETUP_PAID" // all of it: we put it live when everything works
	NativeWentLive   = "WENT_LIVE"
	NativeChangePaid = "CHANGE_PAID" // live, and nothing of what was agreed since is left to pay
	NativeNewParts   = "NEW_PARTS"   // more can be added to a package than they know of
)

func (s *Service) nativeNews(ctx context.Context, main bson.ObjectID, what string) {
	if s.NativeNews != nil && what != "" {
		s.NativeNews(ctx, main, what)
	}
}

// NativeNext moves a client on after it was approved, its days to test ended, or its setup was
// paid: the rest is billed, and with that paid it waits for us to put it live, because the first
// period is billed on that day (owner, 2026-12-26). Paying the rest is a yes too. It answers what
// is new; "" is nothing.
func (s *Service) NativeNext(ctx context.Context, main bson.ObjectID, now time.Time) (string, error) {
	brand, err := s.nativeBrand(ctx, main)
	if err != nil || brand.Stage == nativebrand.Live || brand.OffAt != nil {
		return "", err
	}
	billed, paid, err := s.nativeSetup(ctx, main)
	if err != nil {
		return "", err
	}
	if paid < brand.Price.Setup {
		if billed >= brand.Price.Setup || brand.Stage != nativebrand.Preview {
			return "", nil
		}
		_, err := s.RaiseNativeBill(ctx, main, NativeBill{Setup: true}, nil, now)
		return NativeRestDue, err
	}
	if brand.Stage != nativebrand.Preview || (brand.ApprovedAt != nil && brand.Testing.End == nil) {
		return NativeSetupPaid, nil
	}
	if _, err := s.DB.Collection(nativebrand.Collection).UpdateOne(ctx, bson.D{{Key: "_id", Value: brand.ID}}, bson.D{{Key: "$set", Value: bson.D{{Key: "approvedAt", Value: now}, {Key: "testing.end", Value: nil}, {Key: "problem", Value: nil}}}}); err != nil {
		return "", err
	}
	nativebrand.For(s.DB).Forget()
	return NativeSetupPaid, nil
}

// nativeSetupSettled follows a setup bill that was paid. The money is in: nothing here may
// fail it, and the morning job tries again.
func (s *Service) nativeSetupSettled(ctx context.Context, main bson.ObjectID, now time.Time) {
	what := NativeHalfPaid
	brand, err := s.nativeBrand(ctx, main)
	if err == nil {
		var paid int64
		// All of it before the work is still only the start of the work.
		upFront := brand.Stage == nativebrand.Setup && brand.First() == brand.Price.Setup
		_, paid, err = s.nativeSetup(ctx, main)
		switch {
		case err != nil:
		case brand.Stage == nativebrand.Live:
			if what = ""; paid >= brand.Price.Setup {
				what = NativeChangePaid
			}
		case paid >= brand.Price.Setup && !upFront:
			what, err = s.NativeNext(ctx, main, now)
		}
	}
	if err != nil {
		slog.ErrorContext(ctx, "native_setup_follow_up_failed", "hostelId", main.Hex(), "err", err)
		return
	}
	s.nativeNews(ctx, main, what)
}

// nativeNotice is which notice a day calls for: 7, 3 and 1 days before the end, then every
// day of grace (negative). A day the job missed is caught up on its next run.
func nativeNotice(days int) (int, bool) {
	switch {
	case days > nativeRaiseAhead || days < -nativebrand.GraceDays:
		return 0, false
	case days > 3:
		return 7, true
	case days > 1:
		return 3, true
	case days >= 0:
		return 1, true
	}
	return days, true
}

// claimNotice writes a notice down before it is sent, so a repeated run sends nothing twice.
func (s *Service) claimNotice(ctx context.Context, inv *planInvoice, channel string, offset int, now time.Time) (bool, error) {
	entry := bson.D{{Key: "channel", Value: channel}, {Key: "offset", Value: offset}}
	res, err := s.DB.Collection("subscriptioninvoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: inv.ID}, {Key: "reminders.sent", Value: bson.D{{Key: "$not", Value: bson.D{{Key: "$elemMatch", Value: entry}}}}}},
		bson.D{{Key: "$push", Value: bson.D{{Key: "reminders.sent", Value: append(entry, bson.E{Key: "at", Value: now})}}}})
	return err == nil && res.ModifiedCount == 1, err
}

// NativeRenewals raises the bill of every brand whose period ends within a week and tells
// its owner, and nobody else, on §4's days. It runs with the plan renewals each morning, and
// first gives every brand's open bills the price agreed now.
func (s *Service) NativeRenewals(ctx context.Context, n *notifications.Service, now time.Time) (ordered.Map, error) {
	rows, err := nativebrand.For(s.DB).All(ctx)
	if err != nil {
		return nil, err
	}
	failed, told, raised := 0, 0, 0
	for _, b := range rows {
		fresh, sent, err := s.renewNative(ctx, n, b, now)
		if fresh {
			raised++
		}
		if sent {
			told++
		}
		if err != nil {
			failed++
			slog.ErrorContext(ctx, "native_renewal_failed", "hostelId", b.HostelID.Hex(), "message", err.Error())
		}
	}
	return ordered.Map{{Key: "failed", Value: failed}, {Key: "raised", Value: raised}, {Key: "told", Value: told}}, nil
}

func (s *Service) renewNative(ctx context.Context, n *notifications.Service, b *nativebrand.Row, now time.Time) (raised, told bool, err error) {
	if err := s.RepriceNative(ctx, b.HostelID, nil, now); err != nil {
		return false, false, err
	}
	// Approved, or its days to test are over: the rest is billed.
	if b.Stage == nativebrand.Preview && (b.ApprovedAt != nil || b.TestOver(now)) {
		what, err := s.NativeNext(ctx, b.HostelID, now)
		if what == NativeSetupPaid && b.Testing.End == nil { // told already, and it waits for us
			what = ""
		}
		if err == nil {
			s.nativeNews(ctx, b.HostelID, what)
		}
		return what == NativeRestDue, what != "", err
	}
	state := b.Status(now).State
	if b.OffAt != nil || (state != nativebrand.Live && state != nativebrand.Grace) || b.Period.Cycle == nil {
		return false, false, nil
	}
	if len(b.NewParts()) > 0 {
		s.nativeNews(ctx, b.HostelID, NativeNewParts)
	}
	// A change paid while the standby took the payments goes on now. Nothing when none waits.
	if _, paid, err := s.nativeSetup(ctx, b.HostelID); err != nil {
		return false, false, err
	} else if paid >= b.Price.Setup {
		s.nativeNews(ctx, b.HostelID, NativeChangePaid)
	}
	end := *lastDayOf(b)
	offset, due := nativeNotice(bs.DaysBetween(now, end))
	if !due {
		return false, false, nil
	}
	var h struct {
		IsDeleted bool           `bson:"isDeleted"`
		Name      string         `bson:"name"`
		OwnerID   *bson.ObjectID `bson:"ownerId"`
		Slug      string         `bson:"slug"`
	}
	if err := s.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: b.HostelID}}).Decode(&h); err != nil || h.IsDeleted {
		if errors.Is(err, mongo.ErrNoDocuments) {
			err = nil
		}
		return false, false, err
	}
	inv, err := s.openNative(ctx, b.HostelID, plans.KindNative)
	if err != nil {
		return false, false, err
	}
	if inv == nil {
		if inv, err = s.RaiseNativeBill(ctx, b.HostelID, NativeBill{Cycle: plans.Cycle(*b.Period.Cycle)}, nil, now); err != nil {
			return false, false, err
		}
		raised = true
	}
	if b.Period.PayBy != nil && offset == nativeRaiseAhead { // said on the day it went live
		return raised, false, nil
	}
	// Proof we are still checking: the owner has done their part.
	err = s.DB.Collection("subscriptionpayments").FindOne(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}, {Key: "status", Value: "IN_REVIEW"}}, options.FindOne().SetProjection(bson.D{{Key: "_id", Value: 1}})).Err()
	if !errors.Is(err, mongo.ErrNoDocuments) {
		return raised, false, err
	}
	left, err := s.outstanding(ctx, inv)
	if err != nil {
		return raised, false, err
	}
	in := email.NativeDue{AmountDue: left, DaysLeft: max(0, bs.DaysBetween(now, end)), Ended: bs.DaysBetween(now, end) < 0, EndsOn: email.EmailDate(end), HostelName: h.Name, InvoiceNumber: inv.InvoiceNumber, LastDay: email.EmailDate(bs.DayEnd(end, nativebrand.GraceDays)),
		OwnerName: inv.BilledTo.Name, PayURL: s.SiteURL + "/" + url.PathEscape(h.Slug) + "/admin/billing"}
	if h.OwnerID != nil && n != nil {
		mine, err := s.claimNotice(ctx, inv, "bell", offset, now)
		if err != nil {
			return raised, false, err
		}
		if mine {
			title, body := composeNativeDue(h.Name, left, inv.InvoiceNumber, end, now)
			// PLAN_DUE is the type every installed app already opens on Billing.
			if _, err := n.CreateInApp(ctx, notifications.Input{ActionURL: "/" + url.PathEscape(h.Slug) + "/admin/billing", Body: body, Category: "PAYMENT", HostelID: b.HostelID.Hex(), Priority: "NORMAL", Title: title, UserID: h.OwnerID.Hex(),
				Data: ordered.Map{{Key: "hostelSlug", Value: h.Slug}, {Key: "invoiceNumber", Value: inv.InvoiceNumber}, {Key: "subscriptionInvoiceId", Value: inv.ID.Hex()}, {Key: "type", Value: notifications.PlanDueType}}}); err != nil {
				return raised, false, err
			}
			told = true
		}
	}
	if inv.BilledTo.Email != "" && s.Mail != nil {
		mine, err := s.claimNotice(ctx, inv, "email", offset, now)
		if err != nil || !mine {
			return raised, told, err
		}
		files := s.InvoiceAttachment(ctx, inv.InvoiceNumber, inv.HostelID)
		in.Attached = len(files) > 0
		m := email.NativeBrandingDue(in)
		if r := s.Mail.Send(ctx, email.Message{HostelID: inv.HostelID.Hex(), Ours: true, Category: m.Category, To: []string{inv.BilledTo.Email}, Subject: m.Subject, HTML: m.HTML, Attachments: files}); !r.Sent {
			slog.WarnContext(ctx, "native_due_email_failed", "invoiceNumber", inv.InvoiceNumber, "reason", r.Reason)
			return raised, told, nil
		}
		told = true
	}
	return raised, told, nil
}

// composeNativeDue is the bell and the push. It states facts and never says where to pay:
// Google Play bars that inside an app that sells business software.
func composeNativeDue(hostel string, amount int64, number string, end, now time.Time) (title, body string) {
	body = hostel + " · " + email.Rupees(amount) + " due"
	switch days := bs.DaysBetween(now, end); {
	case days < 0:
		return "Native Branding has ended", body + ". Your own name shows until " + bs.FormatDate(bs.DayEnd(end, nativebrand.GraceDays)) + ". Invoice " + number + "."
	case days == 0:
		title = "Native Branding ends today"
	case days == 1:
		title = "Native Branding ends tomorrow"
	default:
		title = "Native Branding ends in " + strconv.Itoa(days) + " days"
	}
	return title, body + " " + bs.FormatDate(end) + ". Invoice " + number + "."
}

// NativeBillOut is a bill as the superadmin and the owner see it when it is raised.
type NativeBillOut struct {
	Amount        int64  `json:"amount"`
	Cycle         string `json:"cycle"`
	DueAt         any    `json:"dueAt"`
	InvoiceNumber string `json:"invoiceNumber"`
	Kind          string `json:"kind"`
	Status        string `json:"status"`
}

// NativeBillView is a raised bill, ready to answer with.
func NativeBillView(inv *planInvoice) NativeBillOut {
	return NativeBillOut{inv.Amount, inv.Cycle, iso(inv.DueAt), inv.InvoiceNumber, inv.Kind, inv.Status}
}

// NativeCycle reads a period's length from a request.
func NativeCycle(f *valid.Form, key string, optional bool) plans.Cycle {
	v, _ := f.Enum(key, optional, nil, string(plans.Monthly), string(plans.HalfYearly), string(plans.Annual))
	return plans.Cycle(v)
}

// ownerOnly refuses everybody but the hostel's owner: Native Branding is the owner's business.
func (a *Admin) ownerOnly(c *gin.Context, hostelID bson.ObjectID) error {
	_, err := a.Service.ownedMain(c, hostelID)
	return err
}

// OwnedHostel is the main hostel of the owner asking, and an error for everybody else.
func (s *Service) OwnedHostel(c *gin.Context) (bson.ObjectID, error) {
	id, ok, err := firstHostel(authz.From(c))
	if err == nil && !ok {
		err = noHostel()
	}
	if err != nil {
		return id, err
	}
	return s.ownedMain(c, id)
}

func (s *Service) ownedMain(c *gin.Context, hostelID bson.ObjectID) (bson.ObjectID, error) {
	main, owned, err := s.owns(c, hostelID)
	if err == nil && !owned {
		err = payErr(403, "OWNER_ONLY", "Only the hostel's owner can open Native Branding.")
	}
	return main, err
}

// owns is the hostel that is billed, and whether whoever asks is its owner.
func (s *Service) owns(c *gin.Context, hostelID bson.ObjectID) (bson.ObjectID, bool, error) {
	main, err := BillingHostelID(c, s.DB, hostelID)
	if err != nil {
		return main, false, err
	}
	var h struct {
		OwnerID *bson.ObjectID `bson:"ownerId"`
	}
	err = s.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: main}}, options.FindOne().SetProjection(bson.D{{Key: "ownerId", Value: 1}})).Decode(&h)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return main, false, err
	}
	return main, h.OwnerID != nil && h.OwnerID.Hex() == authz.From(c).OwnerUserID(), nil
}

// notTheirs: a bill or receipt of Native Branding, asked for by staff who are not the owner.
func (a *Admin) notTheirs(c *gin.Context, kind, number string, hostelIDs []string) (bool, error) {
	of, err := a.Service.NativeDocument(c, kind, number, hostelIDs)
	if err != nil || of == nil {
		return false, err
	}
	_, owned, err := a.Service.owns(c, *of)
	return !owned, err
}

// NativeDocument is the hostel a bill or receipt of Native Branding is for; nil for any other.
func (s *Service) NativeDocument(c context.Context, kind, number string, hostelIDs []string) (*bson.ObjectID, error) {
	filter := bson.D{{Key: "invoiceNumber", Value: number}}
	if kind == "receipt" {
		var pay struct {
			InvoiceID bson.ObjectID `bson:"invoiceId"`
		}
		err := s.DB.Collection("subscriptionpayments").FindOne(c, receiptOf(number, hostelIDs)).Decode(&pay)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		filter = bson.D{{Key: "_id", Value: pay.InvoiceID}}
	}
	var inv struct {
		HostelID bson.ObjectID `bson:"hostelId"`
	}
	err := s.DB.Collection("subscriptioninvoices").FindOne(c, append(filter, bson.E{Key: "hostelId", Value: scopeIn(hostelIDs)}, isNative)).Decode(&inv)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	return &inv.HostelID, err
}

var (
	nativeKinds = bson.A{plans.KindNativeSetup, plans.KindNative}
	isNative    = bson.E{Key: "kind", Value: bson.D{{Key: "$in", Value: nativeKinds}}}
)

// withoutNative leaves the payments of Native Branding's bills out of a filter: they are not
// the plan's, and staff do not see them.
func (s *Service) withoutNative(ctx context.Context, main bson.ObjectID, filter bson.D) (bson.D, error) {
	ids := []bson.ObjectID{}
	err := s.DB.Collection("subscriptioninvoices").Distinct(ctx, "_id", bson.D{{Key: "hostelId", Value: main}, isNative}).Decode(&ids)
	if err == nil && len(ids) > 0 {
		filter = append(filter, bson.E{Key: "invoiceId", Value: bson.D{{Key: "$nin", Value: ids}}})
	}
	return filter, err
}

// nativeNumber is the native bill a pay route was asked for ("" = the plan's own bill).
func (a *Admin) nativeNumber(c *gin.Context, hostelID bson.ObjectID) (string, error) {
	number := c.Query("invoiceNumber")
	if number == "" {
		return "", nil
	}
	return number, a.ownerOnly(c, hostelID)
}

// nativeBill is POST /hostel-admin/native-branding/bill: the owner renews, early or late,
// for the length they pick.
func (a *Admin) nativeBill(c *gin.Context) {
	p := authz.From(c)
	id, ok, err := firstHostel(p)
	if err == nil && !ok {
		err = noHostel()
	}
	if err == nil {
		err = a.ownerOnly(c, id)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	kind, _ := f.Enum("kind", true, nil, "setup", "period")
	b := NativeBill{Setup: kind == "setup"}
	if !b.Setup {
		b.Cycle = NativeCycle(f, "cycle", false)
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if b.Setup { // it names the fee and when each part is due
		main, err := BillingHostelID(c, a.Service.DB, id)
		var signed bool
		if err == nil {
			signed, err = a.Service.NativeSigned(c, main)
		}
		if err == nil && !signed {
			err = errNativeUnsigned
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	inv, err := a.Service.RaiseNativeBill(c, id, b, &actor, nowMS())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, struct {
		Bill NativeBillOut `json:"bill"`
	}{NativeBillView(inv)}, "Bill ready")
}
