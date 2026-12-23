package hostels

import (
	"errors"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// branchLabelPatch is PATCH /hostel-admin/branches/:branchId: renames the short key
// ("Block B") a hostel in the owner's group goes by. A branch still in DRAFT
// can also take a new name; a live one is renamed through its profile.
func (a *Admin) branchLabelPatch(c *gin.Context) {
	p := authz.From(c)
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	label, _ := f.Str("branchLabel", valid.S{Trim: true, Min: 1, Max: 40})
	name, _ := f.Str("name", valid.S{Opt: true, Trim: true, Min: 2, Max: 160})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if len(p.HostelIDs) == 0 || p.HostelIDs[0] == "" {
		httpx.Fail(c, openFirst())
		return
	}
	mainID, err := a.mainHostelOf(c, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, err := ResolveOwned(c, a.DB, mainID, p.OwnerUserID())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	notFound := branchErr(404, "HOSTEL_NOT_FOUND", "Branch not found.")
	branchID, err := bson.ObjectIDFromHex(c.Param("branchId"))
	if err != nil {
		httpx.Fail(c, notFound)
		return
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	filter := bson.D{{Key: "_id", Value: branchID}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}},
		{Key: "$or", Value: bson.A{bson.D{{Key: "_id", Value: main.ID}}, bson.D{{Key: "parentHostelId", Value: main.ID}}}}}
	set := bson.D{{Key: "branchLabel", Value: label}, {Key: "updatedBy", Value: actor}}
	if name != "" {
		filter = append(filter, bson.E{Key: "parentHostelId", Value: main.ID}, bson.E{Key: "status", Value: "DRAFT"})
		set = append(set, bson.E{Key: "name", Value: name})
	}
	res, err := a.DB.Collection("hostels").UpdateOne(c, filter, bson.D{{Key: "$set", Value: set}})
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if name != "" {
		if res.MatchedCount == 0 {
			httpx.Fail(c, branchErr(409, "BRANCH_NOT_DRAFT", "Only a draft branch can be renamed here."))
			return
		}
		httpx.OK(c, ordered.Map{{Key: "branchLabel", Value: label}, {Key: "name", Value: name}}, "Branch saved")
		return
	}
	if res.MatchedCount == 0 {
		httpx.Fail(c, notFound)
		return
	}
	httpx.OK(c, ordered.Map{{Key: "branchLabel", Value: label}}, "Branch label saved")
}

// branchDelete is DELETE /hostel-admin/branches/:branchId: removes a branch that
// never went live. Archived like any hostel and purged by the hostel-purge sweep
// at once — a draft has nothing to keep — and refused while it holds residents
// or is the hostel this session has open.
func (a *Admin) branchDelete(c *gin.Context) {
	p := authz.From(c)
	if len(p.HostelIDs) == 0 || p.HostelIDs[0] == "" {
		httpx.Fail(c, openFirst())
		return
	}
	mainID, err := a.mainHostelOf(c, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, err := ResolveOwned(c, a.DB, mainID, p.OwnerUserID())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	branchID, err := bson.ObjectIDFromHex(c.Param("branchId"))
	if err != nil {
		httpx.Fail(c, branchErr(404, "HOSTEL_NOT_FOUND", "Branch not found."))
		return
	}
	if p.HostelIDs[0] == branchID.Hex() {
		httpx.Fail(c, branchErr(409, "BRANCH_OPEN", "Switch to another hostel before deleting this branch."))
		return
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	n, err := a.DB.Collection("residents").CountDocuments(c,
		bson.D{{Key: "hostelId", Value: branchID}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}}, options.Count().SetLimit(1))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if n > 0 {
		httpx.Fail(c, branchErr(409, "BRANCH_HAS_RESIDENTS", "This branch has residents. Move them out before deleting it."))
		return
	}
	var owner struct {
		OwnerID *bson.ObjectID `bson:"ownerId"`
	}
	now := time.Now()
	err = a.DB.Collection("hostels").FindOneAndUpdate(c,
		bson.D{{Key: "_id", Value: branchID}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}},
			{Key: "parentHostelId", Value: main.ID}, {Key: "status", Value: "DRAFT"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "isDeleted", Value: true}, {Key: "deletedAt", Value: now}, {Key: "deletedBy", Value: actor},
			{Key: "purgeScheduledAt", Value: now}, {Key: "updatedBy", Value: actor}}}},
		options.FindOneAndUpdate().SetProjection(bson.D{{Key: "ownerId", Value: 1}})).Decode(&owner)
	if errors.Is(err, mongo.ErrNoDocuments) {
		httpx.Fail(c, branchErr(404, "BRANCH_NOT_DRAFT", "Only a draft branch can be deleted."))
		return
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if owner.OwnerID != nil {
		if _, err := a.DB.Collection("users").UpdateOne(c, bson.D{{Key: "_id", Value: *owner.OwnerID}},
			bson.D{{Key: "$pull", Value: bson.D{{Key: "hostelIds", Value: branchID}}}}); err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	if err := a.Audit.Write(c, audit.Entry{Action: "HOSTEL_BRANCH_DELETED", ActorID: actor, EntityID: branchID.Hex(), EntityType: "Hostel", HostelID: branchID,
		Metadata: bson.D{{Key: "mainHostelId", Value: main.ID.Hex()}}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, ordered.Map{{Key: "id", Value: branchID.Hex()}}, "Branch deleted")
}
