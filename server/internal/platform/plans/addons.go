package plans

import (
	"math"
	"strings"
	"time"
)

// Add-ons: packages/shared/src/plans/addons.ts. Services sold on top of a plan
// that does not carry them, at one price a year whatever the plan's cycle.

// HeldAddon is a hostel's add-on. On is the owner's choice and decides the next
// bill; PaidAt unlocks it for as long as the plan runs, or up to Until when set.
type HeldAddon struct {
	On     bool       `bson:"on"`
	PaidAt *time.Time `bson:"paidAt"`
	Slug   string     `bson:"slug"`
	Until  *time.Time `bson:"until"`
}

// BilledAddon is an add-on as it was billed, kept on the invoice.
type BilledAddon struct {
	Amount int64  `bson:"amount" json:"amount"`
	Name   string `bson:"name" json:"name"`
	Slug   string `bson:"slug" json:"slug"`
}

const day = 24 * time.Hour

// AddonsFor is addonsFor: priced services the plan does not already carry.
func AddonsFor(c Catalog, planID string) []Service {
	out := []Service{}
	for _, s := range c.Services {
		if s.AddonYearly > 0 && !PlanIncludes(c, planID, s) {
			out = append(out, s)
		}
	}
	return out
}

// AddonPrice is addonPrice: the share of a yearly price for months, plus any days before them.
func AddonPrice(yearly int64, months int, days int64) int64 {
	return max(1, int64(jsRound(float64(yearly)*float64(months)/12+float64(yearly)*float64(days)/365)))
}

// AddonCovered is addonCovered: paid, and not past its own end.
func AddonCovered(h *HeldAddon, now time.Time) bool {
	return h != nil && h.PaidAt != nil && (h.Until == nil || h.Until.After(now))
}

// HeldBySlug is the hostel's row for an add-on, or nil.
func HeldBySlug(held []HeldAddon, slug string) *HeldAddon {
	for i := range held {
		if held[i].Slug == slug {
			return &held[i]
		}
	}
	return nil
}

// BilledBySlug is the invoice's line for an add-on, or nil.
func BilledBySlug(billed []BilledAddon, slug string) *BilledAddon {
	for i := range billed {
		if billed[i].Slug == slug {
			return &billed[i]
		}
	}
	return nil
}

// AddonBill is the bill AddonLines writes lines for. RunningEnd is the end of
// the paid period already running: an add-on switched on part-way pays for those
// days too. Between is a bill raised between plan bills, which skips what is paid.
type AddonBill struct {
	Between    bool
	Months     int
	Now        time.Time
	RunningEnd *time.Time
}

// AddonLines is addonLines.
func AddonLines(c Catalog, planID string, held []HeldAddon, b AddonBill) []BilledAddon {
	out := []BilledAddon{}
	for _, s := range AddonsFor(c, planID) {
		row := HeldBySlug(held, s.Slug)
		if row == nil || !row.On {
			continue
		}
		covered := AddonCovered(row, b.Now)
		from := &b.Now
		if covered {
			if from = row.Until; from == nil {
				from = b.RunningEnd
			}
		}
		var unpaid time.Duration
		if b.RunningEnd != nil && from != nil {
			unpaid = b.RunningEnd.Sub(*from)
		}
		if b.Between && covered && unpaid <= 0 {
			continue
		}
		days := int64(math.Max(0, math.Floor(float64(unpaid)/float64(day))))
		out = append(out, BilledAddon{Amount: AddonPrice(s.AddonYearly, b.Months, days), Name: s.Name, Slug: s.Slug})
	}
	return out
}

func AddonsTotal(addons []BilledAddon) int64 {
	var sum int64
	for _, a := range addons {
		sum += a.Amount
	}
	return sum
}

// NameWithAddons is nameWithAddons: "Go + Custom Branding", what a bill, its
// receipt and its emails call the plan.
func NameWithAddons(planName string, addons []BilledAddon) string {
	for _, a := range addons {
		planName += " + " + a.Name
	}
	return planName
}

// NameWithoutAddons is nameWithoutAddons: the plan's own name off a billed one.
func NameWithoutAddons(billed string, addons []BilledAddon) string {
	return strings.TrimSuffix(billed, NameWithAddons("", addons))
}

// BillLine is one line of a bill's document.
type BillLine struct {
	Amount      int64
	Description string
}

// InvoiceLines is invoiceLines: a line for the plan, if the bill buys any, and
// one for each add-on. Nil without add-ons, where the document has one line.
func InvoiceLines(addons []BilledAddon, amount int64, planName, period string) []BillLine {
	if len(addons) == 0 {
		return nil
	}
	var out []BillLine
	if plan := amount - AddonsTotal(addons); plan > 0 {
		out = append(out, BillLine{plan, NameWithoutAddons(planName, addons) + " — " + period})
	}
	for _, a := range addons {
		out = append(out, BillLine{a.Amount, a.Name + " — plan add-on"})
	}
	return out
}

// SettledBill is the paid bill SettleAddons reads. PeriodEnd is the period that
// ran before it: an add-on a plan bill left out ends there.
type SettledBill struct {
	Between   bool
	Now       time.Time
	PeriodEnd *time.Time
	Until     *time.Time
}

// SettleAddons is settleAddons: what a hostel holds once a bill is paid.
func SettleAddons(held []HeldAddon, billed []BilledAddon, b SettledBill) []HeldAddon {
	out := []HeldAddon{}
	for _, row := range held {
		switch {
		case BilledBySlug(billed, row.Slug) != nil:
			row.PaidAt, row.Until = &b.Now, b.Until
		case !b.Between && row.PaidAt != nil && row.Until == nil:
			if row.Until = b.PeriodEnd; row.Until == nil {
				row.Until = &b.Now
			}
		}
		out = append(out, row)
	}
	for _, a := range billed {
		if HeldBySlug(held, a.Slug) == nil {
			out = append(out, HeldAddon{On: true, PaidAt: &b.Now, Slug: a.Slug, Until: b.Until})
		}
	}
	return out
}
