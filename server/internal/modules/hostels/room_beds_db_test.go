package hostels

import (
	"context"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/cache"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

// A type's new bed count reaches its numbered rooms and the free beds, and is
// refused when more people live in one of them. Against a throwaway db.
func TestTypeBedsReachTheRooms(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_roombeds?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)

	const kind = "Wow Suites - 1 AC Apartment"
	hostel, room := bson.NewObjectID(), bson.NewObjectID()
	insert := func(coll string, doc bson.D) {
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
	}
	insert("hostels", bson.D{{Key: "_id", Value: hostel}, {Key: "isDeleted", Value: false}, {Key: "roomConfigurations", Value: bson.A{
		bson.D{{Key: "roomType", Value: kind}, {Key: "bedsPerRoom", Value: 3}, {Key: "rooms", Value: 1}, {Key: "vacantBeds", Value: 1}}}}})
	insert("hostelrooms", bson.D{{Key: "_id", Value: room}, {Key: "hostelId", Value: hostel}, {Key: "isDeleted", Value: false},
		{Key: "number", Value: "101"}, {Key: "floor", Value: 1}, {Key: "roomType", Value: kind}, {Key: "beds", Value: 3}})
	for range 2 {
		insert("residents", bson.D{{Key: "hostelId", Value: hostel}, {Key: "roomId", Value: room}, {Key: "roomType", Value: kind}, {Key: "status", Value: "ACTIVE"}, {Key: "isDeleted", Value: false}})
	}

	a := &Admin{DB: db, Cache: &cache.Cache{}}
	if err := a.roomsFit(ctx, hostel, []resize{{kind, 1}}); err == nil {
		t.Fatal("1 bed was accepted for a room two people live in")
	}
	if err := a.roomsFit(ctx, hostel, []resize{{kind, 4}}); err != nil {
		t.Fatal(err)
	}
	raw, err := a.resizeRooms(ctx, hostel, bson.NewObjectID(), []resize{{kind, 4}})
	if err != nil {
		t.Fatal(err)
	}
	var h struct {
		Rooms []struct {
			Beds   float64 `bson:"bedsPerRoom"`
			Vacant float64 `bson:"vacantBeds"`
		} `bson:"roomConfigurations"`
	}
	if err := bson.Unmarshal(raw, &h); err != nil {
		t.Fatal(err)
	}
	if len(h.Rooms) != 1 || h.Rooms[0].Beds != 4 || h.Rooms[0].Vacant != 2 {
		t.Fatalf("after 3 beds became 4 with two living there: %+v", h.Rooms)
	}
}
