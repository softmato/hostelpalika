package hostels

import (
	"context"
	"sync"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
)

// MV-17: taps that arrive together make one hostel, one trial and one branch, and
// different branches asked for at once never go past the plan.
func TestDoubleTap(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	client, err := mongo.Connect(options.Client().ApplyURI(fixture.URI).SetServerSelectionTimeout(2 * time.Second))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.Disconnect(context.Background()) }()
	if err := client.Ping(ctx, nil); err != nil {
		t.Skip("no local Mongo:", err)
	}
	db := client.Database("hostelpalika_doubletap_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	unique := func(coll, field string) {
		_, err := db.Collection(coll).Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: field, Value: 1}}, Options: options.Index().SetUnique(true)})
		must(err)
	}
	unique("hostels", "slug")
	unique("hostelsubscriptions", "hostelId")
	owner, now := bson.NewObjectID(), time.Now().UTC().Truncate(time.Millisecond)
	_, err = db.Collection("users").InsertOne(ctx, bson.M{"_id": owner, "role": "PUBLIC"})
	must(err)

	const taps = 6
	atOnce := func(do func(i int) (bson.ObjectID, error)) (ids map[bson.ObjectID]int, errs []error) {
		ids = map[bson.ObjectID]int{}
		var mu sync.Mutex
		var wg sync.WaitGroup
		for i := range taps {
			wg.Go(func() {
				id, err := do(i)
				mu.Lock()
				defer mu.Unlock()
				if err != nil {
					errs = append(errs, err)
					return
				}
				ids[id]++
			})
		}
		wg.Wait()
		return ids, errs
	}
	count := func(coll string, filter bson.M) int64 {
		t.Helper()
		n, err := db.Collection(coll).CountDocuments(ctx, filter)
		must(err)
		return n
	}

	q := &Quick{DB: db}
	// Names differ on purpose: two of one name also collide on the web address.
	ids, errs := atOnce(func(i int) (bson.ObjectID, error) {
		h, _, err := q.draftHostel(ctx, quickIn{hostelName: "Study Sanjal " + string(rune('A'+i)), phone: "9800000000"}, owner, "o@x.test", now)
		if err == nil {
			_, err = billing.GetOrCreateSubscription(ctx, db, h.ID, "PUBLIC", nil)
		}
		return h.ID, err
	})
	if len(errs) > 0 || len(ids) != 1 || count("hostels", bson.M{}) != 1 || count("hostelsubscriptions", bson.M{}) != 1 {
		t.Fatalf("sign-up: ids %v, errors %v, hostels %d", ids, errs, count("hostels", bson.M{}))
	}

	var main bson.ObjectID
	for main = range ids {
	}
	// The trial is everything in Max, branches included.
	_, err = db.Collection("hostelsubscriptions").UpdateOne(ctx, bson.M{"hostelId": main}, bson.M{"$set": bson.M{"status": "ACTIVE", "trialEndsAt": now.Add(240 * time.Hour), "currentPeriodEnd": now.Add(240 * time.Hour)}})
	must(err)
	a := &Admin{DB: db, Config: platformconfig.New(db), Billing: &billing.Service{DB: db, Config: platformconfig.New(db)}}
	branch := func(name, label string) (bson.ObjectID, error) {
		in := Branch{name, label}
		id, _, err := a.draftBranch(ctx, main, in, bson.D{{Key: "name", Value: in.Name}, {Key: "branchLabel", Value: in.Label}, {Key: "parentHostelId", Value: main}, {Key: "status", Value: "DRAFT"}}, now)
		return id, err
	}
	ids, errs = atOnce(func(int) (bson.ObjectID, error) { return branch("Study Sanjal", "Block B") })
	if len(errs) > 0 || len(ids) != 1 || count("hostels", bson.M{"parentHostelId": main}) != 1 {
		t.Fatalf("branch: ids %v, errors %v", ids, errs)
	}
	allowed, err := a.allowance(ctx, main)
	must(err)
	if allowed.Cap < 2 {
		t.Fatalf("the trial should allow branches, got %+v", allowed)
	}
	for count("hostels", bson.M{"parentHostelId": main}) < int64(allowed.Cap)-1 {
		_, err := branch(bson.NewObjectID().Hex(), "Filler")
		must(err)
	}
	ids, _ = atOnce(func(i int) (bson.ObjectID, error) { return branch("Last "+string(rune('A'+i)), "Block Z") })
	if got := count("hostels", bson.M{"parentHostelId": main}); len(ids) != 1 || got != int64(allowed.Cap) {
		t.Fatalf("one place left, %d got in; %d branches of %d", len(ids), got, allowed.Cap)
	}
}
