package finance

import (
	"testing"
	"time"
)

func TestOneOffIn(t *testing.T) {
	// 2026-12-13 is Mangsir 2083; 2026-10-25 is Kartik 2083.
	mangsir, kartik := time.Date(2026, 12, 13, 6, 34, 0, 0, time.UTC), time.Date(2026, 10, 25, 6, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name        string
		at          time.Time
		status      string
		period      string
		in, carried bool
	}{
		{"raised this month", mangsir, "UNPAID", "2083-08", true, false},
		{"paid stays in its month", mangsir, "PAID", "2083-08", true, false},
		{"unpaid from before shows now", kartik, "UNPAID", "2083-08", true, true},
		{"part paid from before shows now", kartik, "PARTIAL", "2083-08", true, true},
		{"paid from before does not", kartik, "PAID", "2083-08", false, false},
		{"its own month still has it", kartik, "UNPAID", "2083-07", true, false},
		{"not in a later month", mangsir, "UNPAID", "2083-09", false, false},
	} {
		in, carried := OneOffIn(&LedgerInvoice{CreatedAt: &c.at, Status: c.status}, c.period, "2083-08")
		if in != c.in || carried != c.carried {
			t.Errorf("%s: got %v %v, want %v %v", c.name, in, carried, c.in, c.carried)
		}
	}
	// The first minutes of Mangsir 1 in Nepal are still Nov 16 in UTC.
	midnight := time.Date(2026, 11, 16, 18, 20, 0, 0, time.UTC)
	if in, _ := OneOffIn(&LedgerInvoice{CreatedAt: &midnight, Status: "PAID"}, "2083-08", "2083-08"); !in {
		t.Error("a bill raised just after Nepal midnight belongs to the new month")
	}
}

func TestWorstStatus(t *testing.T) {
	for _, c := range [][3]string{{"PAID", "UNPAID", "UNPAID"}, {"NOT_BILLED", "OVERDUE", "OVERDUE"}, {"NOT_BILLED", "PAID", "NOT_BILLED"}, {"PAID", "WRITTEN_OFF", "PAID"}} {
		if got := WorstStatus(c[0], c[1]); got != c[2] {
			t.Errorf("WorstStatus(%s, %s) = %s, want %s", c[0], c[1], got, c[2])
		}
	}
}
