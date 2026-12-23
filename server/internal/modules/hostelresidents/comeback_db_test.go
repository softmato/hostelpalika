package hostelresidents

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
	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
)

// MV-13: someone brought back after a check-out takes a bed again, once however many
// times it is tapped, and is refused when their room type is full.
func TestComingBackTakesABed(t *testing.T) {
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
	db := client.Database("hostelpalika_comeback_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()
	hostel, asha, bikash := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	if _, err := db.Collection("hostels").InsertOne(ctx, bson.M{"_id": hostel, "isDeleted": false, "roomConfigurations": bson.A{
		bson.M{"roomType": "DOUBLE", "rooms": 2, "bedsPerRoom": 2, "vacantBeds": 1}}}); err != nil {
		t.Fatal(err)
	}
	for id, phone := range map[bson.ObjectID]string{asha: "9841000001", bikash: "9841000002"} {
		if _, err := db.Collection("residents").InsertOne(ctx, bson.M{"_id": id, "hostelId": hostel, "firstName": "A", "lastName": "B", "isDeleted": false, "phone": phone,
			"roomType": "DOUBLE", "status": "MOVED_OUT", "moveInDate": time.Now().AddDate(0, -3, 0)}); err != nil {
			t.Fatal(err)
		}
	}
	s := &Service{DB: db, Cap: &hostelrooms.Capacity{DB: db}, Audit: audit.New(db)}
	p := &authz.Principal{UserID: bson.NewObjectID().Hex(), Role: authz.HostelAdmin, HostelIDs: []string{hostel.Hex()}}

	var ok atomic.Int64
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := s.UpdateStatus(ctx, asha.Hex(), "", "SUSPENDED", p); err == nil {
				ok.Add(1)
			}
		}()
	}
	wg.Wait()
	free := func() int {
		var h struct {
			Rooms []struct {
				VacantBeds int `bson:"vacantBeds"`
			} `bson:"roomConfigurations"`
		}
		if err := db.Collection("hostels").FindOne(ctx, bson.M{"_id": hostel}).Decode(&h); err != nil {
			t.Fatal(err)
		}
		return h.Rooms[0].VacantBeds
	}
	if ok.Load() == 0 || free() != 0 {
		t.Fatalf("%d taps worked, %d beds free; want at least 1 and 0", ok.Load(), free())
	}

	_, err = s.UpdateStatus(ctx, bikash.Hex(), "", "SUSPENDED", p)
	if httpx.Code(err) != "ROOM_TYPE_FULL" {
		t.Fatalf("a full room type answered %v", err)
	}
	var r struct{ Status string }
	if err := db.Collection("residents").FindOne(ctx, bson.M{"_id": bikash}).Decode(&r); err != nil || r.Status != "MOVED_OUT" {
		t.Fatalf("refused, yet now %q (%v)", r.Status, err)
	}
}
