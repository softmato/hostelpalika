package hostelresidents

import (
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

func TestStaffChanges(t *testing.T) {
	fee := 12000.0
	before := &Resident{FirstName: "Umang", Phone: "9800000001", MoveInDate: time.Date(2026, 8, 19, 0, 0, 0, 0, time.UTC), MonthlyFee: &fee}
	after := *before
	after.Phone = "9800000002"
	got := staffChanges(before, &after)
	if len(got) != 1 || got[0].Field != "phone" || got[0].From != "9800000001" || got[0].To != "9800000002" {
		t.Fatalf("got %+v", got)
	}
	if n := len(staffChanges(before, before)); n != 0 {
		t.Fatalf("no edit should record nothing, got %d", n)
	}
}

func TestCardChanges(t *testing.T) {
	before := cardSnapshot{fields: ordered.Map{{Key: "fullName", Value: "Ram Thapa"}, {Key: "signature", Value: "data:image/png;base64,AAA"}, {Key: "note", Value: ""}},
		files: map[string]string{"photoAssetId": "6567a1b2c3d4e5f601234567"}}
	after := cardSnapshot{fields: ordered.Map{{Key: "fullName", Value: "Hari Thapa"}, {Key: "signature", Value: "data:image/png;base64,BBB"}},
		files: map[string]string{"photoAssetId": "6567a1b2c3d4e5f601234568"}}
	got := cardChanges(before, after)
	want := []string{"fullName", "photoAssetId", "signature"}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i, f := range want {
		if got[i].Field != f {
			t.Fatalf("field %d = %s, want %s", i, got[i].Field, f)
		}
	}
	if got[2].From != "(drawn signature)" {
		t.Fatalf("signature copied: %v", got[2].From)
	}
}
