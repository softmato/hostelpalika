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

// A coupon's login comes whole or not at all, and a username is lowercased
// before its shape is checked (zod's order).
func TestCodeFieldsLogin(t *testing.T) {
	base := func(extra map[string]any) map[string]any {
		m := map[string]any{"name": "Ram Creator", "commissionType": "AMOUNT", "commissionValue": 500.0}
		for k, v := range extra {
			m[k] = v
		}
		return m
	}
	if _, _, err := codeFields(base(map[string]any{"username": "ram.creator"}), false); err == nil {
		t.Fatal("a username without a password must fail")
	}
	_, login, err := codeFields(base(map[string]any{"username": "Ram.Creator", "password": "longenough", "email": ""}), false)
	if err != nil || login.Username != "ram.creator" || login.Email != "" {
		t.Fatalf("got %+v, %v", login, err)
	}
	if _, _, err := codeFields(base(map[string]any{"username": "ram creator", "password": "longenough"}), false); err == nil {
		t.Fatal("a username with a space must fail")
	}
}
