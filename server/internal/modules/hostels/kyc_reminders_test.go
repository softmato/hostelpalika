package hostels

import (
	"strings"
	"testing"
)

func TestKycReminderText(t *testing.T) {
	steps := []kycStep{{false, "photos", true}, {false, "food", false}, {true, "details", true}, {false, "rules", false}}
	title, body, ok := kycReminderText(&kycOut{Steps: steps, Review: &kycReview{Status: "DRAFT", Missing: []string{"photos"}}})
	if !ok || title != "Complete your KYC" || body != "Still needed: Photos (at least 3). Also left: Weekly food, House rules." {
		t.Fatalf("missing: %q %q %v", title, body, ok)
	}
	if _, body, ok := kycReminderText(&kycOut{Review: &kycReview{Status: "DRAFT", Missing: []string{}}}); !ok || !strings.Contains(body, "Submit") {
		t.Fatalf("ready: %q %v", body, ok)
	}
	for _, k := range []*kycOut{nil, {}, {Review: &kycReview{Status: "SUBMITTED", Missing: []string{"photos"}}}, {Review: &kycReview{Status: "APPROVED"}}} {
		if _, _, ok := kycReminderText(k); ok {
			t.Fatalf("should stay quiet: %+v", k)
		}
	}
}
