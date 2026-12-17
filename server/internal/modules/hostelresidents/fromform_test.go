package hostelresidents

import (
	"testing"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// The market case (owner, 2026-12-16): came on the 15th of one month, paid to the
// 15th of the next, added to the app that month. Bill the 16th to the month end
// now, then whole months.
func TestPaidThroughMidMonthBillsTheRestOfThatMonth(t *testing.T) {
	paid, _ := bs.FromBs(bs.Date{Year: 2082, Month: 9, Day: 15})
	paidTill, billFrom, err := PaidThroughTerms(paid)
	if err != nil {
		t.Fatal(err)
	}
	if paidTill != "2082-08" {
		t.Fatalf("paidTill = %s, want 2082-08 (the month before)", paidTill)
	}
	want, _ := bs.FromBs(bs.Date{Year: 2082, Month: 9, Day: 16})
	if billFrom == nil || !billFrom.Equal(want) {
		t.Fatalf("billFrom = %v, want %v", billFrom, want)
	}

	b, _ := bs.PeriodBounds("2082-09")
	r := finance.Billable{MoveInDate: &paid, BillFrom: billFrom}
	got, err := finance.ComputeInvoiceAmount(30000, r.BillStart(), nil, b)
	if err != nil {
		t.Fatal(err)
	}
	days := int64(b.DaysInMonth - 15)
	if want := 30000 * days / int64(b.DaysInMonth); got.Amount < want-1 || got.Amount > want+1 {
		t.Fatalf("prorated rent = %d, want about %d (%d of %d days)", got.Amount, want, days, b.DaysInMonth)
	}

	next, _ := bs.PeriodBounds("2082-10")
	full, _ := finance.ComputeInvoiceAmount(30000, r.BillStart(), nil, next)
	if full.Amount != 30000 {
		t.Fatalf("next month = %d, want the whole 30000", full.Amount)
	}
}

func TestPaidThroughMonthEndBillsNothingThatMonth(t *testing.T) {
	b, _ := bs.PeriodBounds("2082-09")
	paidTill, billFrom, err := PaidThroughTerms(b.LastDay)
	if err != nil {
		t.Fatal(err)
	}
	if paidTill != "2082-09" || billFrom != nil {
		t.Fatalf("got %s %v, want 2082-09 and no billFrom", paidTill, billFrom)
	}
}
