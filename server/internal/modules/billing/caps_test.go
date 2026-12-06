package billing

import (
	"slices"
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

func TestPlanState(t *testing.T) {
	catalog, _ := plans.Defaults()
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	past, future := now.AddDate(0, 0, -3), now.AddDate(0, 0, 3)
	paid := catalog.Plans[0].ID
	for _, tc := range []struct {
		name string
		sub  *capsSubscription
		kind string
	}{
		{"live paid plan", &capsSubscription{PlanID: &paid, CurrentPeriodEnd: &future}, "paid"},
		{"lifetime plan", &capsSubscription{PlanID: &paid, LifetimeSince: &past}, "paid"},
		{"trial running, plan chosen", &capsSubscription{PlanID: &paid, TrialEndsAt: &future}, "trial"},
		{"paid period lapsed", &capsSubscription{PlanID: &paid, CurrentPeriodEnd: &past}, "free"},
		{"plan chosen, never paid", &capsSubscription{PlanID: &paid, TrialEndsAt: &past}, "free"},
		{"unpaid trial over", &capsSubscription{TrialEndsAt: &past}, "free"},
		{"no trial, no plan", &capsSubscription{}, "none"},
		{"no subscription", nil, "none"},
	} {
		if got := planState(catalog, tc.sub, now).kind; got != tc.kind {
			t.Errorf("%s: got %q, want %q", tc.name, got, tc.kind)
		}
	}

	free := planState(catalog, &capsSubscription{TrialEndsAt: &past}, now)
	if *free.caps["residents"] != 10 || *free.caps["wardens"] != 1 || *free.caps["cooks"] != 1 || free.name != "Free" {
		t.Errorf("free caps: %+v", free)
	}
	if got := seatsOver(free, map[string]int64{"residents": 34, "wardens": 2, "cooks": 1}); !slices.Equal(got, []string{"residents", "wardens"}) {
		t.Errorf("seatsOver: %v", got)
	}
}

// The trial is everything in Max: branches open before any plan is paid.
func TestBranchPlan(t *testing.T) {
	catalog, _ := plans.Defaults()
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	past, future := now.AddDate(0, 0, -3), now.AddDate(0, 0, 3)
	top := catalog.Plans[len(catalog.Plans)-1]
	goID := catalog.Plans[0].ID
	if top.MaxBranches == 0 {
		t.Fatal("top plan has no branches")
	}
	if p, trial := branchPlan(catalog, &capsSubscription{TrialEndsAt: &future}, now); !trial || p == nil || p.ID != top.ID {
		t.Fatalf("running trial: got %v %v, want %s", p, trial, top.ID)
	}
	if p, trial := branchPlan(catalog, &capsSubscription{PlanID: &goID, TrialEndsAt: &future}, now); !trial || p.ID != top.ID {
		t.Fatalf("chosen-unpaid on trial: got %v %v", p, trial)
	}
	if p, trial := branchPlan(catalog, &capsSubscription{PlanID: &goID, CurrentPeriodEnd: &future, TrialEndsAt: &future}, now); trial || p.MaxBranches != 0 {
		t.Fatalf("paid Go: got %v %v", p, trial)
	}
	if p, trial := branchPlan(catalog, &capsSubscription{TrialEndsAt: &past}, now); trial || p != nil {
		t.Fatalf("trial over: got %v %v", p, trial)
	}
}

// A creator coupon's percent: rounded like the rules file, capped at 90.
func TestCouponPrice(t *testing.T) {
	for _, c := range []struct {
		amount  int64
		percent int
		want    int64
	}{{1699, 20, 1359}, {999, 0, 999}, {1000, 100, 100}, {1000, -5, 1000}} {
		if got := couponPrice(c.amount, c.percent); got != c.want {
			t.Errorf("couponPrice(%d, %d) = %d, want %d", c.amount, c.percent, got, c.want)
		}
	}
}

func TestServiceUnlocked(t *testing.T) {
	catalog, _ := plans.Defaults()
	now := time.Date(2026, 12, 6, 0, 0, 0, 0, time.UTC)
	past, future := now.AddDate(0, 0, -3), now.AddDate(0, 0, 3)
	maxID, proID := "max", "pro"
	const slug = "public-page-branding"
	for _, tc := range []struct {
		name string
		sub  *capsSubscription
		slug string
		want bool
	}{
		{"live Max", &capsSubscription{PlanID: &maxID, CurrentPeriodEnd: &future}, slug, true},
		{"lifetime Max", &capsSubscription{PlanID: &maxID, LifetimeSince: &past}, slug, true},
		{"trial running", &capsSubscription{TrialEndsAt: &future}, slug, true},
		{"live Pro", &capsSubscription{PlanID: &proID, CurrentPeriodEnd: &future}, slug, false},
		{"Max lapsed", &capsSubscription{PlanID: &maxID, CurrentPeriodEnd: &past}, slug, false},
		{"trial over", &capsSubscription{TrialEndsAt: &past}, slug, false},
		{"no subscription", nil, slug, false},
		{"unknown service", &capsSubscription{PlanID: &maxID, CurrentPeriodEnd: &future}, "no-such-service", false},
	} {
		if got := serviceUnlocked(catalog, tc.sub, tc.slug, now); got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
	if got := PlanNameFor(catalog, slug); got != "Max" {
		t.Errorf("PlanNameFor: %q", got)
	}
}
