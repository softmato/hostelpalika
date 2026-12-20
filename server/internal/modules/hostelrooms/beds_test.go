package hostelrooms

import "testing"

// The owner's bed count for a type wins over the guess an old app sends.
func TestRoomBedsPrefersTheOwnersCount(t *testing.T) {
	two, three := 2, 3
	for _, c := range []struct {
		kind  string
		own   int
		unit  bool
		asked *int
		want  int
	}{
		{"Double Sharing", 4, false, &two, 4},
		{"Double Sharing", 4, false, nil, 4},
		{"Double Sharing", 4, false, &three, 3},
		{"2 BHK", 1, true, &three, 1},
	} {
		if got := roomBeds(c.kind, c.own, c.unit, c.asked); got != c.want {
			t.Errorf("roomBeds(%q) = %d, want %d", c.kind, got, c.want)
		}
	}
}
