package hostelrooms

import (
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// A room used as an office or kitchen is never a bed of its type, and never free.
func TestNotForResidentsRoomsHoldNoBeds(t *testing.T) {
	cs := []Config{Config(bson.D{{Key: "roomType", Value: "Double"}, {Key: "bedsPerRoom", Value: int32(2)}, {Key: "rooms", Value: int32(3)}, {Key: "vacantBeds", Value: int32(6)}})}
	rooms := []roomRow{
		{ID: bson.NewObjectID(), Beds: 2, RoomType: "Double"},
		{ID: bson.NewObjectID(), Beds: 2, RoomType: "Double", UsedAs: "Office room"},
		{ID: bson.NewObjectID(), Beds: 2, RoomType: "Double", UsedAs: "Kitchen"},
	}
	got := DeriveCounts(cs, rooms, nil)[0]
	if got.rooms() != 1 || got.vacant() != 2 {
		t.Fatalf("rooms=%v vacant=%v, want 1 and 2", got.rooms(), got.vacant())
	}
	views := viewRooms(rooms, nil, nil)
	if views[1].Free != 0 || views[1].UsedAs != "Office room" || views[0].Free != 2 {
		t.Fatalf("views = %+v", views)
	}
	if FloorTitle(0, map[string]string{"0": "Lobby"}) != "Lobby" || FloorTitle(2, nil) != "2nd floor" {
		t.Fatal("FloorTitle")
	}
}
