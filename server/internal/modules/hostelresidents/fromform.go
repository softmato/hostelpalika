package hostelresidents

import (
	"context"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/ledger"
	"github.com/softmato/hostelpalika/server/internal/modules/residents"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// FormTerms is what staff set on the Check screen when they add someone who
// already lives here (`POST /existing/one`). The hostel's money is the hostel's
// call: the resident's own form never sets any of it.
type FormTerms struct {
	// PaidThrough is the last day the hostel was already paid for. Mid-month, the
	// rest of that month is billed prorated (Resident.billFrom).
	PaidThrough *time.Time
	// RentOverride replaces the rate card for this resident (Resident.monthlyFee).
	RentOverride *int64
	FeeReason    string
	// BillDeposit puts the deposit on a bill. Off, it is only recorded as collected.
	BillDeposit bool
	// AdmissionFee is billed when above zero.
	AdmissionFee int64

	billFrom *time.Time // from PaidThrough
}

// PaidThroughTerms turns "rent paid up to this day" into what billing reads:
// the last whole month paid (`paidTill`) and, when the day is mid-month, the
// first day still owed (`billFrom`). Paid to a month's last day pays that month.
func PaidThroughTerms(d time.Time) (paidTill string, billFrom *time.Time, err error) {
	day := bs.CalendarDay(d)
	period, err := bs.PeriodOf(day)
	if err != nil {
		return "", nil, err
	}
	b, err := bs.PeriodBounds(period)
	if err != nil {
		return "", nil, err
	}
	if !day.Before(b.LastDay) {
		return period, nil, nil
	}
	prev, err := bs.AddMonths(period, -1)
	if err != nil {
		return "", nil, err
	}
	next := day.AddDate(0, 0, 1)
	return prev, &next, nil
}

// RentDueMonth is one month the add will bill right away for someone already living here.
type RentDueMonth struct {
	Amount   int64
	DayRange string
	Label    string
	Period   string
	Prorated bool
}

func rentDueJSON(months []RentDueMonth) []ordered.Map {
	out := make([]ordered.Map, len(months))
	for i, m := range months {
		var rng any
		if m.DayRange != "" {
			rng = m.DayRange
		}
		out[i] = ordered.Map{{Key: "amount", Value: m.Amount}, {Key: "dayRange", Value: rng}, {Key: "label", Value: m.Label}, {Key: "period", Value: m.Period}, {Key: "prorated", Value: m.Prorated}}
	}
	return out
}

// rentDue is what billing will raise when someone paid up to paidThrough is added
// today: every month after it up to this one, the part month prorated, each at
// that month's concession — the same arithmetic the billing run uses.
func (s *Service) rentDue(ctx context.Context, hostel bson.ObjectID, rent int64, paidThrough time.Time) ([]RentDueMonth, error) {
	paidTill, billFrom, err := PaidThroughTerms(paidThrough)
	if err != nil {
		return nil, err
	}
	months := []RentDueMonth{}
	for _, period := range residents.UnpaidMonths(paidTill, currentPeriod()) {
		b, err := bs.PeriodBounds(period)
		if err != nil {
			return nil, err
		}
		var conc struct {
			PercentOff int64 `bson:"percentOff"`
		}
		if err := s.DB.Collection("rentconcessions").FindOne(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "period", Value: period}}).Decode(&conc); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			return nil, err
		}
		amt, err := finance.ComputeInvoiceAmount(ledger.DiscountRent(rent, conc.PercentOff), billFrom, nil, b)
		if err != nil {
			return nil, err
		}
		if amt.Amount <= 0 {
			continue
		}
		m := RentDueMonth{Amount: amt.Amount, Label: residents.MonthLabel(period), Period: period, Prorated: amt.Proration != nil}
		if m.Prorated && billFrom != nil {
			m.DayRange, _ = bs.FormatDayRange(*billFrom, b.LastDay)
		}
		months = append(months, m)
	}
	return months, nil
}

// joiningForExisting bills what staff switched on for someone already living here:
// the admission fee and/or the deposit, as one joining invoice. A deposit left off
// the bill stays on the resident as collected, and the history says who chose that.
func (s *Service) joiningForExisting(ctx context.Context, hostel bson.ObjectID, residentID string, deposit int64, terms *FormTerms, p *authz.Principal) ordered.Map {
	if _, err := bson.ObjectIDFromHex(residentID); err != nil {
		return nil
	}
	return s.joiningAdmission(ctx, hostel, residentID, deposit, terms, p).JSON()
}

// joiningAdmission is joiningForExisting before it is written out.
func (s *Service) joiningAdmission(ctx context.Context, hostel bson.ObjectID, residentID string, deposit int64, terms *FormTerms, p *authz.Principal) Admission {
	rid, err := bson.ObjectIDFromHex(residentID)
	if err != nil {
		return Admission{Reason: err.Error()}
	}
	q := &Quote{Currency: "NPR"}
	if terms.AdmissionFee > 0 {
		q.AdmissionFee, q.AdmissionPayable, q.StdAdmission = float64(terms.AdmissionFee), float64(terms.AdmissionFee), float64(terms.AdmissionFee)
	}
	if terms.BillDeposit && deposit > 0 {
		q.DepositAmount, q.StdDeposit = float64(deposit), float64(deposit)
	} else if deposit > 0 {
		s.financeAudit(ctx, p, hostel, rid, "RESIDENT_DEPOSIT_RECORDED", float64(deposit), 0, "Collected before HostelPalika — not billed")
	}
	if q.Payable() <= 0 {
		return Admission{Reason: "NO_ADMISSION_FEE"}
	}
	return s.RaiseAdmission(ctx, hostel, rid, bs.Today(now()), q, terms.FeeReason, p)
}
