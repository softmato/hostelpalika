package hostels

import (
	"context"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/platform/cache"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

// A rename reaches every place that matches on the name and nobody else's hostel;
// a gym goes on a floor with no beds. Against a throwaway db (a replica set: it needs transactions).
func TestRoomNamesAndSharedSpaces(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_roomnames?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)

	const from, to = "Double Sharing", "Double Deluxe"
	hostel, other, actor, room := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	insert := func(coll string, doc bson.D) {
		t.Helper()
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
	}
	named := func(name string) bson.D { return bson.D{{Key: "roomType", Value: name}} }
	for _, id := range []bson.ObjectID{hostel, other} {
		insert("hostels", bson.D{{Key: "_id", Value: id}, {Key: "isDeleted", Value: false}, {Key: "roomTypes", Value: bson.A{"Single", from}},
			{Key: "roomConfigurations", Value: bson.A{append(named(from), bson.E{Key: "bedsPerRoom", Value: 2}, bson.E{Key: "rooms", Value: 1}, bson.E{Key: "vacantBeds", Value: 1}), named("Single")}},
			{Key: "photos", Value: bson.A{named(from), named("Gym"), named(from)}}, {Key: "shortStays", Value: bson.D{{Key: "rates", Value: bson.A{named(from)}}}},
			{Key: "sharedSpaces", Value: bson.A{bson.D{{Key: "name", Value: "Gym"}, {Key: "items", Value: bson.A{"Treadmill"}}}}}})
		own := bson.E{Key: "hostelId", Value: id}
		insert("feeschedules", bson.D{own, {Key: "rates", Value: bson.A{named("Single"), named(from)}}})
		insert("existingresidentlists", bson.D{own, {Key: "rows", Value: bson.A{named(from)}}})
		for _, coll := range []string{"residentapplications", "bookings"} {
			insert(coll, append(bson.D{own}, named(from)...))
		}
	}
	insert("hostelrooms", bson.D{{Key: "_id", Value: room}, {Key: "hostelId", Value: hostel}, {Key: "isDeleted", Value: false}, {Key: "number", Value: "101"}, {Key: "floor", Value: 1}, {Key: "roomType", Value: from}, {Key: "beds", Value: 2}})
	insert("residents", bson.D{{Key: "hostelId", Value: hostel}, {Key: "roomId", Value: room}, {Key: "roomType", Value: from}, {Key: "status", Value: "ACTIVE"}, {Key: "isDeleted", Value: false}})
	insert("residents", bson.D{{Key: "hostelId", Value: hostel}, {Key: "roomType", Value: from}, {Key: "status", Value: "MOVED_OUT"}})

	if err := renameRoomType(ctx, db, hostel, actor, from, to, false); err != nil {
		t.Fatal(err)
	}
	count := func(coll string, filter bson.D) int64 {
		t.Helper()
		n, err := db.Collection(coll).CountDocuments(ctx, filter)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	for _, at := range [][2]string{{"hostels", "roomConfigurations.roomType"}, {"hostels", "photos.roomType"}, {"hostels", "shortStays.rates.roomType"}, {"hostels", "roomTypes"},
		{"feeschedules", "rates.roomType"}, {"existingresidentlists", "rows.roomType"}, {"residentapplications", "roomType"}, {"bookings", "roomType"}, {"residents", "roomType"}, {"hostelrooms", "roomType"}} {
		key := "hostelId"
		if at[0] == "hostels" {
			key = "_id"
		}
		if n := count(at[0], bson.D{{Key: key, Value: hostel}, {Key: at[1], Value: from}}); n != 0 {
			t.Errorf("%s.%s still holds the old name", at[0], at[1])
		}
		if n := count(at[0], bson.D{{Key: key, Value: hostel}, {Key: at[1], Value: to}}); n == 0 {
			t.Errorf("%s.%s never got the new name", at[0], at[1])
		}
		if n := count(at[0], bson.D{{Key: key, Value: other}, {Key: at[1], Value: to}}); n != 0 {
			t.Errorf("%s.%s changed on another hostel", at[0], at[1])
		}
	}

	rooms := &hostelrooms.Service{DB: db, Cap: &hostelrooms.Capacity{DB: db, Bump: &cache.Cache{}}}
	l, err := rooms.Add(ctx, hostel, hostelrooms.AddIn{Beds: 1, Floor: 0, Numbers: []string{"G1"}, RoomType: "Gym"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	if l.Rooms[0].UsedAs != "Gym" || l.Rooms[0].Free != 0 || l.Totals.Beds != 2 {
		t.Fatalf("the gym counted as beds: %+v %+v", l.Rooms[0], l.Totals)
	}
	if err := renameRoomType(ctx, db, hostel, actor, "Gym", "Fitness", true); err != nil {
		t.Fatal(err)
	}
	if n := count("hostelrooms", bson.D{{Key: "hostelId", Value: hostel}, {Key: "roomType", Value: "Fitness"}, {Key: "usedAs", Value: "Fitness"}}); n != 1 {
		t.Fatal("the gym on the floor kept its old name")
	}
	gym, _ := bson.ObjectIDFromHex(l.Rooms[0].ID)
	none, kind, fitness := "", to, "Fitness"
	if _, err := rooms.Update(ctx, hostel, gym, hostelrooms.UpdateIn{UsedAs: &none}, actor); err == nil {
		t.Fatal("a gym was given to residents")
	}
	if _, err := rooms.Update(ctx, hostel, room, hostelrooms.UpdateIn{RoomType: &fitness}, actor); err == nil {
		t.Fatal("a room somebody lives in became a gym")
	}
	if l, err = rooms.Update(ctx, hostel, gym, hostelrooms.UpdateIn{RoomType: &kind}, actor); err != nil {
		t.Fatal(err)
	}
	if l.Rooms[0].UsedAs != "" || l.Rooms[0].Free != 2 || l.Totals.Beds != 4 {
		t.Fatalf("a gym turned into a double: %+v %+v", l.Rooms[0], l.Totals)
	}
	if l, err = rooms.Update(ctx, hostel, gym, hostelrooms.UpdateIn{RoomType: &fitness}, actor); err != nil || l.Rooms[0].UsedAs != "Fitness" {
		t.Fatalf("a double turned into a gym: %v", err)
	}
}

func TestSpacesChange(t *testing.T) {
	row := &profileRow{Spaces: []SharedSpace{{Name: "Gym"}, {Name: "Hall"}}}
	row.Rooms = append(row.Rooms, struct {
		RoomType    string   `bson:"roomType"`
		MonthlyRent *float64 `bson:"monthlyRent"`
		Unit        bool     `bson:"unit"`
		Beds        float64  `bson:"bedsPerRoom"`
		BedName     string   `bson:"bedName"`
		Items       []string `bson:"items"`
	}{RoomType: "Single"})
	run := func(in *profileInput) (bson.A, bson.D, error) {
		var set, update bson.D
		dropped, err := spacesChange(in, row, &set, &update)
		return dropped, update, err
	}
	if _, _, err := run(&profileInput{spacesSet: true, spaces: []SharedSpace{{Name: "single"}}}); err == nil {
		t.Error("a space took a room type's name")
	}
	if _, _, err := run(&profileInput{roomsSet: true, rooms: []RoomCfg{{RoomType: "gym"}}}); err == nil {
		t.Error("an old app's room type took a space's name")
	}
	dropped, update, err := run(&profileInput{spacesSet: true, spaces: []SharedSpace{{Name: "Gym"}}})
	if err != nil || len(dropped) != 1 || dropped[0] != "Hall" || len(update) != 1 {
		t.Errorf("dropping the hall: %v %v %v", dropped, update, err)
	}
	if _, err := renameCheck(row, "Gym", "SINGLE"); err == nil {
		t.Error("a rename took a room type's name")
	}
	if space, err := renameCheck(row, "Gym", "GYM"); err != nil || !space {
		t.Error("a space could not change its own letters", err)
	}
}
