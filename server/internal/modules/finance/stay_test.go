package finance

import (
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// Same cases as apps/web/src/modules/finance/stay-nights.test.ts.
func TestStayNights(t *testing.T) {
	day := func(month, d int) time.Time {
		out, err := bs.FromBs(bs.Date{Year: 2083, Month: month, Day: d})
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	poush, _ := bs.PeriodBounds("2083-09")
	magh, _ := bs.PeriodBounds("2083-10")
	inPoush := int(poush.LastDay.Sub(poush.Start).Hours()/24) + 1
	nights := func(in time.Time, out *time.Time, span bs.Bounds) int {
		s, ok := StayNights(&Billable{MoveInDate: &in, MoveOutDate: out}, span.Start, span.LastDay)
		if !ok {
			return 0
		}
		return s.Nights
	}
	at := func(month, d int) *time.Time { t := day(month, d); return &t }
	for _, c := range []struct {
		name string
		in   time.Time
		out  *time.Time
		span bs.Bounds
		want int
	}{
		{"check-in to the night before check-out", day(9, 2), at(9, 5), poush, 3},
		{"same-day check-out is one night", day(9, 2), at(9, 2), poush, 1},
		{"split at month end, first month", day(9, inPoush-1), at(10, 3), poush, 2},
		{"split at month end, second month", day(9, inPoush-1), at(10, 3), magh, 2},
		{"no night in a month never reached", day(9, 2), at(9, 5), magh, 0},
		{"no check-out runs to month end", day(9, 10), nil, poush, inPoush - 9},
	} {
		if got := nights(c.in, c.out, c.span); got != c.want {
			t.Errorf("%s: got %d nights, want %d", c.name, got, c.want)
		}
	}
}
