package hostels

import (
	"slices"
	"strings"
	"testing"
	"time"
)

func TestKycReminderText(t *testing.T) {
	title, body, ok := kycReminderText(&kycOut{Review: &kycReview{Status: "DRAFT", Missing: []string{"location", "photos"}}})
	if !ok || title != "Complete your KYC: 2 steps left" || body != "Next: Map pin." {
		t.Fatalf("missing: %q %q %v", title, body, ok)
	}
	for _, key := range kycRequired {
		if kycStepLabel[key] == "" {
			t.Fatalf("no label for %q", key)
		}
	}
	if _, body, ok := kycReminderText(&kycOut{Review: &kycReview{Status: "DRAFT", Missing: []string{}}}); !ok || !strings.Contains(body, "Send KYC") {
		t.Fatalf("ready: %q %v", body, ok)
	}
	for _, k := range []*kycOut{nil, {}, {Review: &kycReview{Status: "SUBMITTED", Missing: []string{"photos"}}}, {Review: &kycReview{Status: "APPROVED"}}} {
		if _, _, ok := kycReminderText(k); ok {
			t.Fatalf("should stay quiet: %+v", k)
		}
	}
}

func TestKycEmailDue(t *testing.T) {
	made := time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC)
	trial := made.AddDate(0, 0, 17) // its own emails go on day 14 and day 17
	sent := []int{}
	for day := 0; day <= 92; day++ {
		if kycEmailDue(made, made.AddDate(0, 0, day), &trial) {
			sent = append(sent, day)
		}
	}
	want := []int{1, 3, 7, 21, 28, 35, 42, 49, 56, 63, 70, 77, 84}
	if !slices.Equal(sent, want) {
		t.Fatalf("days = %v, want %v", sent, want)
	}
}
