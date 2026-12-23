package hostelrooms

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
)

// MV-11: people admitted at the same moment each take a bed of their own, never more
// than there are, and giving back stops at the number of beds.
func TestClaimsAtOnce(t *testing.T) {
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
	db := client.Database("hostelpalika_capacity_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()
	hostel := bson.NewObjectID()
	if _, err := db.Collection("hostels").InsertOne(ctx, bson.M{"_id": hostel, "isDeleted": false, "roomConfigurations": bson.A{
		bson.M{"roomType": "SINGLE", "rooms": 4, "bedsPerRoom": 1, "vacantBeds": 4},
		bson.M{"roomType": "FOUR_SHARING", "rooms": 2, "bedsPerRoom": 4, "vacantBeds": 5}}}); err != nil {
		t.Fatal(err)
	}
	k := &Capacity{DB: db}
	atOnce := func(n int, do func() error) int64 {
		var ok atomic.Int64
		var wg sync.WaitGroup
		for range n {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if do() == nil {
					ok.Add(1)
				}
			}()
		}
		wg.Wait()
		return ok.Load()
	}
	vacant := func() (four, single, summary int) {
		t.Helper()
		var h struct {
			Rooms []struct {
				RoomType   string `bson:"roomType"`
				VacantBeds int    `bson:"vacantBeds"`
			} `bson:"roomConfigurations"`
			Summary struct {
				VacantBeds int `bson:"vacantBeds"`
			} `bson:"capacitySummary"`
		}
		if err := db.Collection("hostels").FindOne(ctx, bson.M{"_id": hostel}).Decode(&h); err != nil {
			t.Fatal(err)
		}
		return h.Rooms[1].VacantBeds, h.Rooms[0].VacantBeds, h.Summary.VacantBeds
	}

	if got := atOnce(8, func() error { return k.Claim(ctx, hostel, "FOUR_SHARING") }); got != 5 {
		t.Fatalf("%d of 8 got a bed, 5 were free", got)
	}
	if four, single, _ := vacant(); four != 0 || single != 4 {
		t.Fatalf("free beds: four sharing %d, single %d", four, single)
	}
	atOnce(12, func() error { return k.Release(ctx, hostel, "FOUR_SHARING") })
	if four, single, _ := vacant(); four != 8 || single != 4 {
		t.Fatalf("after giving back: four sharing %d of 8, single %d", four, single)
	}
	if err := k.Claim(ctx, hostel, "FOUR_SHARING"); err != nil {
		t.Fatal(err)
	}
	if four, single, summary := vacant(); summary != four+single {
		t.Fatalf("the summary says %d free, the rooms %d", summary, four+single)
	}
}
