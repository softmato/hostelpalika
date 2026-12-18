package hostels

import "testing"

func TestNamesLookAlike(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{
		{"Wow Residency THAPATHALI", "Wow Residency-Thapathali Branch", true}, // the resident who took the owner's form
		{"Wow Residency", "Wow Residency-Thapathali Branch", true},
		{"Everest Boys Hostel", "everest", true},
		{"Everest", "Everest View", false},
		{"Wow Residency Baneshwor", "Wow Residency-Thapathali Branch", false},
		{"My New Hostel", "Second One", false},
		{"Hostel", "The Hostel", false},
	} {
		if got := NamesLookAlike(c.a, c.b); got != c.want {
			t.Errorf("NamesLookAlike(%q, %q) = %v, want %v", c.a, c.b, got, c.want)
		}
	}
}
