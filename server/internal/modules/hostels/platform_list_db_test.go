package hostels

import (
	"context"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

// The Support page's two filters: a suspended hostel is never also live.
func TestListLiveAndSuspended(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_listtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)

	now := time.Now().UTC()
	suspension := func(started time.Time) bson.M {
		return bson.M{"startedAt": started, "graceEndsAt": now.Add(24 * time.Hour)}
	}
	for name, row := range map[string]bson.M{
		"published": {"status": "PUBLISHED"}, "approved": {"status": "APPROVED"},
		"unpaid":    {"status": "PUBLISHED", "suspension": suspension(now.Add(-time.Hour))},
		"scheduled": {"status": "PUBLISHED", "suspension": suspension(now.Add(time.Hour))},
		"stopped":   {"status": "SUSPENDED"}, "draft": {"status": "DRAFT"}, "refused": {"status": "REJECTED"},
	} {
		row["name"], row["isDeleted"], row["createdAt"] = name, false, now
		if _, err := db.Collection("hostels").InsertOne(ctx, row); err != nil {
			t.Fatal(err)
		}
	}
	p := &Platform{Admin: &Admin{DB: db}}
	for stage, want := range map[string][]string{
		"live":      {"approved", "published", "scheduled"},
		"suspended": {"stopped", "unpaid"},
		"approved":  {"approved", "published", "scheduled", "unpaid"}, // Hostel Approvals, unchanged
	} {
		res, err := p.runList(ctx, listFilter{Stage: &stage, Now: now, Limit: 50})
		if err != nil {
			t.Fatal(err)
		}
		rows, err := p.pageRows(ctx, res.IDs)
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]bool{}
		for _, r := range rows {
			got[hostelDoc{r}.str("name")] = true
		}
		if len(got) != len(want) || res.Total != len(want) {
			t.Errorf("%s = %v (total %d), want %v", stage, got, res.Total, want)
		}
		for _, name := range want {
			if !got[name] {
				t.Errorf("%s: %s is missing", stage, name)
			}
		}
		// The tab counts ignore the tab.
		if res.Access["live"] != 3 || res.Access["suspended"] != 2 || res.Stages["owner"] != 1 {
			t.Errorf("%s counts = %v %v", stage, res.Access, res.Stages)
		}
	}
}
