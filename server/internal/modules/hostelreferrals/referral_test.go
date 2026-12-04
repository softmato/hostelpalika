package hostelreferrals

import "testing"

// describeCouponOffer's cases in hostel-referral.rules.test.ts.
func TestDescribeCoupon(t *testing.T) {
	for _, c := range []struct {
		b    PlanBonus
		pct  int
		want string
	}{
		{PlanBonus{Months: 1}, 20, "20% off and 1 month free on your first plan"},
		{PlanBonus{}, 15, "15% off on your first plan"},
		{PlanBonus{Days: 10}, 0, "10 days free on your first plan"},
		{PlanBonus{}, 0, ""},
	} {
		if got := DescribeCoupon(c.b, c.pct); got != c.want {
			t.Errorf("DescribeCoupon(%+v, %d) = %q, want %q", c.b, c.pct, got, c.want)
		}
	}
}
