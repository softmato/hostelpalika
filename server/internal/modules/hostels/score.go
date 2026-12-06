package hostels

import (
	"strings"
	"unicode/utf16"

	"github.com/softmato/hostelpalika/server/internal/platform/zschema"
)

// profileCheck is one item of packages/shared/src/constants/profile-score.ts;
// keep the two in step (keys, labels, order and thresholds).
type profileCheck struct {
	Key, Label string
	pass       func(hostelDoc) bool
}

var profileChecks = []profileCheck{
	{"photos", "Add at least 5 photos", func(h hostelDoc) bool { return arrayLen(h, "photos") >= 5 }},
	{"roomPhoto", "Add a photo of a room", func(h hostelDoc) bool {
		for _, p := range h.docs("photos") {
			if p.str("kind") == "ROOM" {
				return true
			}
		}
		return false
	}},
	{"description", "Write a description of at least 150 letters", func(h hostelDoc) bool {
		return len(utf16.Encode([]rune(zschema.JSTrim(h.str("description"))))) >= 150
	}},
	{"rooms", "Add room types with their rent", func(h hostelDoc) bool {
		for _, r := range h.docs("roomConfigurations") {
			if r.num("monthlyRent") > 0 {
				return true
			}
		}
		return false
	}},
	{"facilities", "List at least 5 facilities", func(h hostelDoc) bool { return arrayLen(h, "facilities") >= 5 }},
	{"food", "Say how many meals a day you give", func(h hostelDoc) bool { return h.num("food", "mealsPerDay") > 0 }},
	{"gate", "Show visitors how to find your gate", func(h hostelDoc) bool { return arrivalGuide(h) != nil }},
	{"rules", "Add your hostel rules", func(h hostelDoc) bool { return arrayLen(h, "rules") > 0 }},
	{"phone", "Add a contact phone", func(h hostelDoc) bool { return zschema.JSTrim(h.str("contact", "phone")) != "" }},
	{"address", "Add the street address or a landmark", func(h hostelDoc) bool {
		return zschema.JSTrim(h.str("location", "address")) != "" || zschema.JSTrim(h.str("location", "landmark")) != ""
	}},
}

func arrayLen(h hostelDoc, path ...string) int {
	arr, ok := h.val(path...).ArrayOK()
	if !ok {
		return 0
	}
	vals, _ := arr.Values()
	return len(vals)
}

type missingCheck struct {
	Key   string `json:"key"`
	Label string `json:"label"`
}

// profileScore is profileScore(): the score out of 100 (Math.round) and the
// checks still to do, in checklist order.
func profileScore(h hostelDoc) (int, []missingCheck) {
	missing := []missingCheck{}
	for _, c := range profileChecks {
		if !c.pass(h) {
			missing = append(missing, missingCheck{c.Key, c.Label})
		}
	}
	n := len(profileChecks)
	return (200*(n-len(missing)) + n) / (2 * n), missing
}

// nameMatch is nameMatch(): 2 the whole name, 1 part of it, 0 not at all.
func nameMatch(name string, q *string) int {
	if q == nil {
		return 0
	}
	want := strings.ToLower(zschema.JSTrim(*q))
	if want == "" {
		return 0
	}
	have := strings.ToLower(zschema.JSTrim(name))
	if have == want {
		return 2
	}
	if strings.Contains(have, want) {
		return 1
	}
	return 0
}
