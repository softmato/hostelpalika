package hostels

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

func nameTaken(name string) error {
	return httpx.NewError(409, "ROOM_TYPE_TAKEN", `You already have "`+email.RoomTypeLabel(name)+`". Use another name.`, nil)
}

// spacesChange applies new shared spaces (a gym, a study hall) to set, refuses a name
// used twice, drops the photos of what is gone and returns the names dropped.
func spacesChange(in *profileInput, row *profileRow, set, update *bson.D) (bson.A, error) {
	if !in.roomsSet && !in.spacesSet {
		return nil, nil
	}
	var types, spaces []string
	if in.roomsSet {
		for _, r := range in.rooms {
			types = append(types, r.RoomType)
		}
	} else {
		for _, r := range row.Rooms {
			types = append(types, r.RoomType)
		}
	}
	list := row.Spaces
	if in.spacesSet {
		list = in.spaces
	}
	for _, s := range list {
		spaces = append(spaces, s.Name)
	}
	if len(spaces) > 0 {
		seen, once := map[string]bool{}, slices.Clone(types)
		slices.Sort(once)
		for _, name := range append(slices.Compact(once), spaces...) {
			key := strings.ToLower(strings.TrimSpace(name))
			if seen[key] {
				return nil, nameTaken(name)
			}
			seen[key] = true
		}
	}
	var dropped bson.A
	if in.spacesSet {
		docs := bson.A{}
		for _, s := range in.spaces {
			docs = append(docs, s)
		}
		*set = append(*set, bson.E{Key: "sharedSpaces", Value: docs})
		for _, s := range row.Spaces {
			if !slices.Contains(spaces, s.Name) {
				dropped = append(dropped, s.Name)
			}
		}
	}
	// Dropping a type or a space takes its photos with it. A $pull, not a rewrite of the
	// whole array from an earlier read, so a photo added meanwhile is never lost (PROF-1).
	if in.roomsSet || len(dropped) > 0 {
		kept := bson.A{}
		for _, name := range append(slices.Clone(types), spaces...) {
			kept = append(kept, name)
		}
		*update = append(*update, bson.E{Key: "$pull", Value: bson.D{{Key: "photos", Value: bson.D{{Key: "kind", Value: "ROOM"}, {Key: "roomType", Value: bson.D{{Key: "$nin", Value: kept}}}}}}})
	}
	return dropped, nil
}

// renameRoomType is renameRoomType. The name is the key everything matches on (rent, beds,
// photos, residents, bookings), so every place that holds it changes in one transaction.
// Past rate cards and residents who left change too: an old month is still priced by looking
// the name up. Bills already made keep the words they were printed with.
func renameRoomType(ctx context.Context, db *mongo.Database, hostel, actor bson.ObjectID, from, to string, space bool) error {
	now := time.Now().UTC().Truncate(time.Millisecond)
	return appmongo.InTx(ctx, db, func(ctx context.Context) error {
		// field of the rows in list that hold the old name; list "" is a top-level field.
		rename := func(coll string, filter bson.D, list, field string) error {
			key, at := field, field
			opts := options.UpdateMany()
			if list != "" {
				key, at = list+"."+field, list+".$[row]."+field
				opts.SetArrayFilters([]any{bson.D{{Key: "row." + field, Value: from}}})
			}
			_, err := db.Collection(coll).UpdateMany(ctx, append(slices.Clone(filter), bson.E{Key: key, Value: from}),
				bson.D{{Key: "$set", Value: bson.D{{Key: at, Value: to}, {Key: "updatedAt", Value: now}}}}, opts)
			return err
		}
		own, theirs := bson.D{{Key: "_id", Value: hostel}}, bson.D{{Key: "hostelId", Value: hostel}}
		list, field := "roomConfigurations", "roomType"
		if space {
			list, field = "sharedSpaces", "name"
		}
		hostels := db.Collection("hostels")
		_, err := hostels.UpdateOne(ctx, append(slices.Clone(own), bson.E{Key: "roomTypes", Value: from}), bson.D{{Key: "$set", Value: bson.D{{Key: "roomTypes.$", Value: to}}}})
		if err != nil {
			return err
		}
		if _, err := hostels.UpdateOne(ctx, own, bson.D{{Key: "$set", Value: bson.D{{Key: "updatedBy", Value: actor}, {Key: "updatedAt", Value: now}}}}); err != nil {
			return err
		}
		type step struct {
			coll        string
			filter      bson.D
			list, field string
		}
		steps := []step{{"hostels", own, list, field}, {"hostels", own, "photos", "roomType"}, {"hostels", own, "shortStays.rates", "roomType"}}
		if space {
			steps = append(steps, step{"hostelrooms", append(slices.Clone(theirs), bson.E{Key: "roomType", Value: from}), "", "usedAs"})
		} else {
			steps = append(steps, step{"residents", theirs, "", "roomType"}, step{"residentapplications", theirs, "", "roomType"}, step{"bookings", theirs, "", "roomType"},
				step{"feeschedules", theirs, "rates", "roomType"}, step{"existingresidentlists", theirs, "rows", "roomType"})
		}
		for _, s := range append(steps, step{"hostelrooms", theirs, "", "roomType"}) {
			if err := rename(s.coll, s.filter, s.list, s.field); err != nil {
				return err
			}
		}
		return nil
	})
}

// roomTypeRename is PATCH /hostel-admin/room-types.
func (a *Admin) roomTypeRename(c *gin.Context) {
	p, err := a.Guards.RequireHostelCapability(c, profileCap)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	requested := bodyHostelID(f)
	from, _ := f.Str("from", valid.S{Trim: true, Min: 1, Max: 80})
	to, _ := f.Str("to", valid.S{Trim: true, Min: 1, Max: 80})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	id, raw, err := a.scopedHostel(c, p, requested)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var row profileRow
	if err := bson.Unmarshal(raw, &row); err != nil {
		httpx.Fail(c, err)
		return
	}
	space, err := renameCheck(&row, from, to)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if from != to {
		actor, err := httpx.OID(p.UserID, "user id")
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		if err := renameRoomType(c, a.DB, id, actor, from, to, space); err != nil {
			httpx.Fail(c, err)
			return
		}
		if err := a.Audit.Write(c, audit.Entry{Action: "ROOM_TYPE_RENAMED", ActorID: actor, EntityID: id.Hex(), EntityType: "Hostel", HostelID: id,
			Metadata: bson.D{{Key: "from", Value: from}, {Key: "to", Value: to}}}); err != nil {
			httpx.Fail(c, err)
			return
		}
		a.Cache.PublicChanged(c)
		if raw, err = a.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: id}}).Raw(); errors.Is(err, mongo.ErrNoDocuments) {
			err = hostelNotFound
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	httpx.OK(c, photoOut{SerializeHostel(raw, time.Now())}, "Room type renamed")
}

// renameCheck says whether from is a shared space, or why it cannot become to.
func renameCheck(row *profileRow, from, to string) (space bool, err error) {
	known, taken := false, false
	see := func(name string, isSpace bool) {
		if name == from {
			known, space = true, space || isSpace
		} else if strings.EqualFold(name, to) {
			taken = true
		}
	}
	for _, r := range row.Rooms {
		see(r.RoomType, false)
	}
	for _, s := range row.Spaces {
		see(s.Name, true)
	}
	switch {
	case !known:
		return false, httpx.NewError(404, "ROOM_TYPE_NOT_FOUND", `"`+from+`" is not one of your room types.`, nil)
	case space && utf8.RuneCountInString(to) > 40:
		return false, httpx.NewError(422, "ROOM_TYPE_NAME_TOO_LONG", "Keep the name within 40 characters.", nil)
	case taken:
		return false, nameTaken(to)
	}
	return space, nil
}
