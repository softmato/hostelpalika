package hostels

import (
	"slices"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// The same fixtures as apps/web/src/lib/profile-score.test.ts.
func TestProfileScore(t *testing.T) {
	keys := func(m []missingCheck) (out []string) {
		for _, c := range m {
			out = append(out, c.Key)
		}
		return out
	}
	empty, _ := bson.Marshal(bson.D{})
	if score, missing := profileScore(hostelDoc{empty}); score != 0 || len(missing) != 10 {
		t.Fatalf("empty: %d %v", score, keys(missing))
	}
	raw, _ := bson.Marshal(bson.D{
		{Key: "contact", Value: bson.D{{Key: "phone", Value: "9800000000"}}},
		{Key: "facilities", Value: bson.A{"WiFi", "Hot water", "Laundry", "CCTV", "Parking"}},
		{Key: "location", Value: bson.D{{Key: "landmark", Value: "Near the stadium"}}},
		{Key: "photos", Value: bson.A{bson.D{{Key: "kind", Value: "ROOM"}}}},
	})
	score, missing := profileScore(hostelDoc{raw})
	if want := []string{"photos", "description", "rooms", "food", "gate", "rules"}; score != 40 || !slices.Equal(keys(missing), want) {
		t.Fatalf("partial: %d %v", score, keys(missing))
	}
}

func TestNameMatch(t *testing.T) {
	s := func(v string) *string { return &v }
	for _, c := range []struct {
		q    *string
		want int
	}{{s(" everest boys hostel "), 2}, {s("everest"), 1}, {s("annapurna"), 0}, {nil, 0}} {
		if got := nameMatch("Everest Boys Hostel", c.q); got != c.want {
			t.Fatalf("%v: %d want %d", c.q, got, c.want)
		}
	}
}
