package plans

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"
)

// Vectors come from testdata/vectors/generate.ts, which runs the TS catalogue.

func eq(t *testing.T, label string, got, want any) {
	t.Helper()
	g, _ := json.Marshal(got)
	var a, b any
	_ = json.Unmarshal(g, &a)
	w, _ := json.Marshal(want)
	_ = json.Unmarshal(w, &b)
	if !reflect.DeepEqual(a, b) {
		t.Errorf("%s: got %s, want %s", label, g, w)
	}
}

func TestVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../testdata/vectors/plans.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Catalogs map[string]Catalog
		Lifetime Lifetime
		Cases    []struct {
			Catalog, Period  string
			EventRuns        bool
			BestEventPercent float64
			Best             []struct {
				Cycle           Cycle
				Percent, Saving float64
			}
			Plans []struct {
				ID            string
				Monthly       float64
				ListMonthly   float64
				Rank          int
				Below         *string
				ResidentRange string
				PortalAccess  []AccessLine
				NewServices   []string
				CardServices  []string
				Includes      []bool
				Cycles        []struct {
					Cycle               Cycle
					Total, Rate, Saving float64
				}
				Months []struct {
					Months int
					Total  float64
					Cycle  Cycle
					Label  string
				}
			}
		}
		LifetimeCases []struct {
			Now, NepalDay, Window, Off, Open string
		}
		LifetimeOffers []struct {
			PlanID string
			Offer  *Offer
		}
		SeatsLeft        []struct{ Seats, Sold, Left int }
		TotalSeats       int
		MonthsEquivalent []struct {
			Price, Monthly float64
			Months         *float64
		}
		EndsAt []struct {
			Day string
			At  *int64
		}
		FormatDay []struct{ Day, Text string }
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}

	for _, c := range v.Cases {
		raw := v.Catalogs[c.Catalog]
		cat := SellingCatalog(raw, c.Period)
		label := c.Catalog + " " + c.Period
		eq(t, label+" eventRuns", EventRuns(raw, c.Period), c.EventRuns)
		eq(t, label+" bestEvent", BestEventPercent(cat), c.BestEventPercent)
		for _, b := range c.Best {
			eq(t, label+" best", []float64{BestDiscountPercent(cat, b.Cycle), BestSaving(cat, b.Cycle)}, []float64{b.Percent, b.Saving})
		}
		for i, want := range c.Plans {
			p := cat.Plans[i]
			l := fmt.Sprintf("%s %s", label, p.ID)
			var below *string
			if b := PlanBelow(cat, p.ID); b != nil {
				below = &b.ID
			}
			slugs := func(s []Service) []string {
				out := []string{}
				for _, x := range s {
					out = append(out, x.Slug)
				}
				return out
			}
			includes := []bool{}
			for _, s := range cat.Services {
				includes = append(includes, PlanIncludes(cat, p.ID, s))
			}
			eq(t, l, []any{p.ID, p.Monthly, ListMonthlyOf(p), PlanRank(cat, p.ID), below, ResidentRangeLabel(cat, p)},
				[]any{want.ID, want.Monthly, want.ListMonthly, want.Rank, want.Below, want.ResidentRange})
			eq(t, l+" access", PortalAccessLines(cat, p), want.PortalAccess)
			eq(t, l+" new", slugs(NewServicesForPlan(cat, p.ID)), want.NewServices)
			eq(t, l+" card", slugs(CardServicesForPlan(cat, p.ID)), want.CardServices)
			eq(t, l+" includes", includes, want.Includes)
			for _, cy := range want.Cycles {
				eq(t, l+" "+string(cy.Cycle), []float64{CycleTotal(p, cy.Cycle), MonthlyRateFor(p, cy.Cycle), SavingFor(p, cy.Cycle)},
					[]float64{cy.Total, cy.Rate, cy.Saving})
			}
			for _, m := range want.Months {
				eq(t, fmt.Sprintf("%s %d months", l, m.Months),
					[]any{MonthsTotal(p, m.Months), CycleForMonths(m.Months), MonthsLabel(cat, m.Months)},
					[]any{m.Total, m.Cycle, m.Label})
			}
		}
	}

	for _, c := range v.LifetimeCases {
		now, _ := time.Parse(time.RFC3339Nano, c.Now)
		off, open := v.Lifetime, v.Lifetime
		off.Enabled = false
		open.StartsOn, open.EndsOn = "", ""
		eq(t, c.Now, []string{LifetimeWindow(v.Lifetime, now), LifetimeWindow(off, now), LifetimeWindow(open, now)},
			[]string{c.Window, c.Off, c.Open})
	}
	for _, c := range v.LifetimeOffers {
		eq(t, "offer "+c.PlanID, LifetimeOfferFor(v.Lifetime, c.PlanID), c.Offer)
	}
	for _, c := range v.SeatsLeft {
		eq(t, "seats", LifetimeSeatsLeft(c.Seats, c.Sold), c.Left)
	}
	eq(t, "total seats", LifetimeTotalSeats(v.Lifetime), v.TotalSeats)
	for _, c := range v.MonthsEquivalent {
		m, ok := LifetimeMonthsEquivalent(c.Price, c.Monthly)
		if ok != (c.Months != nil) || (ok && m != *c.Months) {
			t.Errorf("monthsEquivalent %v/%v: %v", c.Price, c.Monthly, m)
		}
	}
	for _, c := range v.EndsAt {
		at, ok := LifetimeEndsAt(c.Day)
		if ok != (c.At != nil) || (ok && at != *c.At) {
			t.Errorf("endsAt %q: %d", c.Day, at)
		}
	}
	for _, c := range v.FormatDay {
		eq(t, "formatDay", FormatLifetimeDay(c.Day), c.Text)
	}
}

// The embedded defaults are the standard vector catalogue.
func TestDefaults(t *testing.T) {
	raw, _ := os.ReadFile("../../../testdata/vectors/plans.json")
	var v struct {
		Catalogs map[string]Catalog
		Lifetime Lifetime
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	catalog, lifetime := Defaults()
	eq(t, "plans", catalog, v.Catalogs["standard"])
	eq(t, "lifetime", lifetime, v.Lifetime)
}

// Every kind of bill an add-on can be on, against what TS answered.
func TestAddons(t *testing.T) {
	raw, err := os.ReadFile("../../../testdata/vectors/plans.json")
	if err != nil {
		t.Fatal(err)
	}
	type held struct {
		On            bool
		PaidAt, Until *time.Time
		Slug          string
	}
	type line struct {
		Amount      int64
		Description string
	}
	var v struct {
		Catalogs   map[string]Catalog
		AddonCases []struct {
			Between, Covered       bool
			Held, Settled          []held
			Months                 int
			Now                    time.Time
			RunningEnd             *time.Time
			PlanID, PlanName, Back string
			Lines                  []BilledAddon
			Document, Alone        []line
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.AddonCases) == 0 {
		t.Fatal("no add-on cases")
	}
	doc := func(lines []BillLine) []line {
		var out []line
		for _, l := range lines {
			out = append(out, line(l))
		}
		return out
	}
	for i, c := range v.AddonCases {
		l := fmt.Sprintf("add-on case %d (%s)", i, c.PlanID)
		rows := []HeldAddon{}
		for _, h := range c.Held {
			rows = append(rows, HeldAddon{On: h.On, PaidAt: h.PaidAt, Slug: h.Slug, Until: h.Until})
		}
		lines := AddonLines(v.Catalogs["standard"], c.PlanID, rows, AddonBill{Between: c.Between, Months: c.Months, Now: c.Now, RunningEnd: c.RunningEnd})
		name, amount := NameWithAddons("Go", lines), 999+AddonsTotal(lines)
		eq(t, l+" lines", lines, c.Lines)
		eq(t, l+" names", []string{name, NameWithoutAddons(name, lines)}, []string{c.PlanName, c.Back})
		eq(t, l+" document", doc(InvoiceLines(lines, amount, name, "Monthly")), c.Document)
		eq(t, l+" alone", doc(InvoiceLines(lines, amount-999, name, "Monthly")), c.Alone)
		covered := false
		if len(rows) > 0 {
			covered = AddonCovered(&rows[0], c.Now)
		}
		eq(t, l+" covered", covered, c.Covered)
		got := []held{}
		for _, h := range SettleAddons(rows, lines, SettledBill{Between: c.Between, Now: c.Now, PeriodEnd: c.RunningEnd}) {
			got = append(got, held{On: h.On, PaidAt: h.PaidAt, Slug: h.Slug, Until: h.Until})
		}
		eq(t, l+" settled", got, c.Settled)
	}
}

// What a Native Branding package costs and how a lead reads, the cases TS passes too
// (native-brand.test.ts), and that the shipped list is the one they are about.
func TestNativePackages(t *testing.T) {
	raw, err := os.ReadFile("../../../testdata/vectors/native-brand.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		List     NativeList
		Packages []struct {
			Name, Lead, Address string
			Cycle               Cycle
			Parts               []string
			Price               NativePrice
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if c, _ := Defaults(); !reflect.DeepEqual(c.Native, v.List) || len(v.Packages) < 7 {
		t.Fatalf("%d cases, list %+v, shipped %+v", len(v.Packages), v.List, c.Native)
	}
	for _, p := range v.Packages {
		if got := v.List.Package(p.Parts, p.Address == "ours"); got != p.Price {
			t.Errorf("%s: %+v", p.Name, got)
		}
		if got := v.List.Lead(p.Parts, p.Cycle, p.Address == "ours"); p.Lead != "" && got != p.Lead {
			t.Errorf("%s: %q", p.Name, got)
		}
	}
	// A list is not saved with a web portal that costs nothing. TS: site-config.validation.test.ts.
	less := func(year, setup int64) NativeList {
		l := v.List
		l.Annual, l.Setup = l.Annual-year, l.Setup-setup
		return l
	}
	portal := v.List.Package([]string{}, false)
	for name, x := range map[string]struct {
		list NativeList
		fine bool
	}{"shipped": {v.List, true}, "one rupee a year": {less(portal.Annual-1, 0), true}, "free year": {less(portal.Annual, 0), false}, "no setup fee": {less(0, portal.Setup), true}, "setup below its parts": {less(0, portal.Setup+1), false}} {
		if got := x.list.Problem(); (got == "") != x.fine {
			t.Errorf("%s: %q", name, got)
		}
	}
}
