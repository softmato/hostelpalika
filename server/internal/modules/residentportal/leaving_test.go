package residentportal

import (
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

func TestEarliestDayInMonths(t *testing.T) {
	today := time.Date(2026, 10, 27, 0, 0, 0, 0, time.UTC)
	next, err := earliestDay(today, notice{Months: 1})
	if err != nil {
		t.Fatal(err)
	}
	day, _ := bs.DayOfMonth(today)
	nextDay, _ := bs.DayOfMonth(next)
	from, _ := bs.PeriodOf(today)
	period, _ := bs.AddMonths(from, 1)
	nextPeriod, _ := bs.PeriodOf(next)
	if nextDay != day || nextPeriod != period || next.Hour() != 0 {
		t.Fatalf("one month from %s gave %s", today, next)
	}
	if week, _ := earliestDay(today, notice{Days: 7}); !week.Equal(today.AddDate(0, 0, 7)) {
		t.Fatalf("seven days gave %s", week)
	}
	if got := (notice{Months: 1}).phrase(); got != "1 month's notice" {
		t.Fatal(got)
	}
}
