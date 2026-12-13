package finance

import (
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// A one-off is a bill with no month: admission fee and deposit, or old dues. The
// Payments list and its month strip used to skip them, so a joining bill was owed
// and nobody at the hostel could see or collect it (2026-12-13).

// Unfinished is a bill somebody still has to deal with.
func Unfinished(status string) bool {
	return status == "UNPAID" || status == "OVERDUE" || status == "PENDING_PROOF" || status == "PARTIAL"
}

// OneOffIn says whether a one-off belongs on period's list: the month it was
// raised, and the current month for as long as it is unpaid. carried marks the
// second case, where only what is left counts, so no payment is counted twice.
func OneOffIn(inv *LedgerInvoice, period, current string) (in, carried bool) {
	at := inv.CreatedAt
	if at == nil {
		at = inv.DueDate
	}
	if at == nil {
		at = &time.Time{}
	}
	raised, err := bs.PeriodOf(*at)
	if err != nil {
		raised = ""
	}
	if raised == period {
		return true, false
	}
	carried = period == current && raised < current && Unfinished(inv.Status)
	return carried, carried
}

// statusOrder is most urgent first; WorstStatus picks one word for a resident
// holding several bills.
var statusOrder = []string{"OVERDUE", "PARTIAL", "UNPAID", "PENDING_PROOF", "NOT_BILLED", "PAID", "WRITTEN_OFF"}

func WorstStatus(a, b string) string {
	for _, s := range statusOrder {
		if a == s || b == s {
			return s
		}
	}
	return a
}
