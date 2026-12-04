package hostels

import (
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// An approved main must stay open when a new branch still owes its KYC
// (field bug 2026-12-04: adding branches froze the main hostel).
func TestActiveKycRowFollowsTheShownHostel(t *testing.T) {
	main, branch := bson.NewObjectID(), bson.NewObjectID()
	rows := []kycRow{
		{ID: branch, Name: "Branch", ParentHostelID: &main, Slug: "branch"},
		{ID: main, Name: "Main", Slug: "main"},
	}
	ids := []string{branch.Hex(), main.Hex()} // a claim-back can put a branch first

	if got := activeKycRow(rows, ids, ""); got == nil || got.ID != main {
		t.Fatalf("no header: want the main hostel, got %+v", got)
	}
	if got := activeKycRow(rows, ids, branch.Hex()); got == nil || got.ID != branch {
		t.Fatalf("branch header: want the branch, got %+v", got)
	}
	if got := activeKycRow(rows, ids, "branch"); got == nil || got.ID != branch {
		t.Fatalf("branch slug: want the branch, got %+v", got)
	}
	if got := activeKycRow(rows, ids, bson.NewObjectID().Hex()); got == nil || got.ID != main {
		t.Fatalf("foreign header: want the main hostel, got %+v", got)
	}
	// A deleted hostel (no row) is never picked.
	if got := activeKycRow(rows[:1], ids, main.Hex()); got == nil || got.ID != branch {
		t.Fatalf("deleted main: want the live branch, got %+v", got)
	}
}
