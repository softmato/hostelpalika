package hostels

import "testing"

func TestNotLiveReason(t *testing.T) {
	if r := notLiveReason(true, false, "PUBLISHED", "VERIFIED"); r != nil {
		t.Fatalf("live hostel got reason %q", *r)
	}
	for _, c := range [][2]string{{"DRAFT", "VERIFIED"}, {"PENDING_APPROVAL", "PENDING"}, {"APPROVED", "VERIFIED"}, {"REJECTED", "REJECTED"}, {"SUSPENDED", "VERIFIED"}, {"PUBLISHED", "PENDING"}} {
		if notLiveReason(true, false, c[0], c[1]) == nil {
			t.Fatalf("%v should not be live", c)
		}
	}
	if notLiveReason(true, true, "PUBLISHED", "VERIFIED") == nil || notLiveReason(false, false, "", "") == nil {
		t.Fatal("archived or missing hostel should not be live")
	}
}
