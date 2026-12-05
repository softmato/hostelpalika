package router

import (
	"testing"
	"time"
)

// One scheduled closure runs across a month change: each run must bill its own month.
func TestBillingPeriodFollowsTheClock(t *testing.T) {
	npt := time.FixedZone("NPT", 5*3600+45*60)
	for _, c := range []struct {
		asked string
		now   time.Time
		want  string
	}{
		{"", time.Date(2026, 11, 15, 0, 15, 0, 0, npt), "2083-07"}, // Kartik
		{"", time.Date(2026, 11, 17, 0, 15, 0, 0, npt), "2083-08"}, // Mangsir: no longer stuck on Kartik
		{"2083-05", time.Date(2026, 11, 17, 0, 15, 0, 0, npt), "2083-05"},
	} {
		got, err := billingPeriod(c.asked, c.now)
		if err != nil || got != c.want {
			t.Fatalf("billingPeriod(%q, %v) = %q, %v; want %q", c.asked, c.now, got, err, c.want)
		}
	}
}
