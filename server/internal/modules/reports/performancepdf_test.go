package reports

import (
	"bytes"
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
)

func TestChangeLabelAndRupees(t *testing.T) {
	for _, c := range []struct {
		cur, prev float64
		want      string
	}{{0, 0, "-"}, {5, 0, "New"}, {5, 5, "No change"}, {6, 5, "+20%"}, {4, 5, "-20%"}} {
		if got := changeLabel(c.cur, c.prev); got != c.want {
			t.Errorf("changeLabel(%v,%v) = %q, want %q", c.cur, c.prev, got, c.want)
		}
	}
	if got := pdfRupees(120000.4); got != "Rs 1,20,000" {
		t.Errorf("pdfRupees = %q", got)
	}
}

// A hundred expenses must paginate rather than run off the page or panic.
func TestPerformancePDFRenders(t *testing.T) {
	rows := make([]ordered.Map, 100)
	for i := range rows {
		rows[i] = ordered.Map{{Key: "amount", Value: 100}, {Key: "categoryLabel", Value: "Gas"}, {Key: "paidBy", Value: "CASH"}, {Key: "spentOn", Value: "2026-09-01"}, {Key: "recordedBy", Value: ordered.Map{{Key: "name", Value: "Ram"}}}}
	}
	body, name, err := RenderPerformancePDF(ordered.Map{
		{Key: "generatedAt", Value: "2026-10-01T00:00:00.000Z"}, {Key: "hostelName", Value: "Test"},
		{Key: "period", Value: ordered.Map{{Key: "month", Value: "2083-05"}, {Key: "previousMonth", Value: "2083-04"}, {Key: "start", Value: "2026-08-17T00:00:00.000Z"}, {Key: "end", Value: "2026-09-16T00:00:00.000Z"}}},
		{Key: "moneyOut", Value: ordered.Map{{Key: "out", Value: 10000}, {Key: "rows", Value: rows}}},
	}, nil)
	if err != nil || name != "performance-2083-05.pdf" || !bytes.HasPrefix(body, []byte("%PDF")) {
		t.Fatalf("name %q, err %v", name, err)
	}
}

// The lists behind the figures run onto as many pages as they need; nothing is cut.
func TestPerformancePDFPrintsEveryDetailRow(t *testing.T) {
	pages := func(rows int) int {
		at := time.Date(2026, 9, 2, 6, 0, 0, 0, time.UTC)
		det := &perfDetails{Rooms: []perfRoom{{Type: "DOUBLE_SHARING", Rooms: 10, Beds: 20, Occupied: 17, Free: 3}}}
		for i := 0; i < rows; i++ {
			det.Rent = append(det.Rent, perfRent{Name: "Resident", Room: "204, Double Sharing", Billed: 12000, Paid: 5000, Method: "ESEWA", PaidOn: &at})
			det.Received = append(det.Received, perfReceived{At: at, Name: "Resident", Method: "CASH", Receipt: "RCP-EDU-2083-05-00012", Amount: 5000})
		}
		body, _, err := RenderPerformancePDF(ordered.Map{
			{Key: "generatedAt", Value: "2026-10-01T00:00:00.000Z"}, {Key: "hostelName", Value: "Test"},
			{Key: "period", Value: ordered.Map{{Key: "month", Value: "2083-05"}, {Key: "previousMonth", Value: "2083-04"}, {Key: "start", Value: "2026-08-17T00:00:00.000Z"}, {Key: "end", Value: "2026-09-16T00:00:00.000Z"}}},
			{Key: "details", Value: det},
		}, pdf.NewLetterhead("Test", "", nil, nil, false))
		if err != nil {
			t.Fatal(err)
		}
		return bytes.Count(body, []byte("/Type /Page\n")) + bytes.Count(body, []byte("/Type /Page "))
	}
	short, long := pages(2), pages(60)
	if short < 3 || long <= short+1 {
		t.Fatalf("pages: %d rows of 2, %d rows of 60", short, long)
	}
}

// Check-ins are counted by Nepali month, whatever English month the day is in:
// 20 Aug and 10 Sep 2026 are both Bhadra 2083, 20 Sep is Aswin.
func TestCheckInMonthsAreNepali(t *testing.T) {
	on := func(m time.Month, d int) *time.Time { x := time.Date(2026, m, d, 6, 0, 0, 0, time.UTC); return &x }
	rows, total := checkInMonths([]movedInOn{{nil, 1}, {on(8, 20), 2}, {on(9, 10), 3}, {on(9, 20), 1}})
	if total != 7 || len(rows) != 3 || rows[1]["month"] != "Bhadra 2083" || rows[1]["count"] != int64(5) || rows[2]["month"] != "Aswin 2083" {
		t.Fatalf("total %d rows %v", total, rows)
	}
}
