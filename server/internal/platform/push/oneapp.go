package push

import (
	"context"
	"log/slog"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// ours are HostelPalika's own messages: never in a client's app while it wears the client's name.
var ours = map[string]bool{"COMMUNITY": true, "PLATFORM": true, "STORE_ORDER": true}

// place is the model of a phone, or a browser. An install that does not say yet may be any of them.
func (d device) place() string {
	if d.Platform == "WEB" {
		return d.UserAgent
	}
	return d.DeviceID
}

// oneApp is oneAppPerPhone (docs/NATIVE_BRANDING.md H4). A person may have our app and their
// hostel's own app on one phone, or our site and the hostel's in one browser. Their hostel's
// message goes to the hostel's app, everything else to ours, and to the other one only where
// the first is missing. A failed read rings both: twice is better than not at all.
func (s *Sender) oneApp(ctx context.Context, devices []device, p Payload) []device {
	theirs := false
	for _, d := range devices {
		theirs = theirs || d.Client != ""
	}
	if !theirs {
		return devices
	}
	store := nativebrand.For(s.DB)
	rows, err := store.All(ctx)
	brands := map[string]*nativebrand.Row{}
	covers := map[string]bool{}
	for _, r := range rows {
		brands[r.Slug] = r
		if err == nil && p.HostelID != "" {
			covers[r.Slug], err = store.Covers(ctx, r, p.HostelID)
		}
	}
	if err != nil {
		slog.WarnContext(ctx, "native brands: a message may ring in two apps", "err", err)
		return devices
	}
	now := time.Now()
	rank := func(d device) int {
		r := brands[d.Client]
		switch {
		case d.Client == "":
			return 2
		case r == nil || !r.ShowsTo(d.UserID, now): // switched off or gone, it is HostelPalika by another icon
			return 1
		case covers[d.Client]:
			return 3
		case p.HostelID == "" && !ours[p.Category]:
			return 1
		}
		return 0 // another hostel's message could not even be opened there
	}
	byPerson := map[bson.ObjectID][]device{}
	for _, d := range devices {
		byPerson[d.UserID] = append(byPerson[d.UserID], d)
	}
	kept := make([]device, 0, len(devices))
	for _, d := range devices {
		mine, rings := rank(d), true
		for _, o := range byPerson[d.UserID] {
			if rank(o) > mine && o.Platform == d.Platform && (o.place() == "" || d.place() == "" || o.place() == d.place()) {
				rings = false
			}
		}
		if mine > 0 && rings {
			kept = append(kept, d)
		}
	}
	return kept
}
