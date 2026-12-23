package billing

import (
	"context"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

// hostelPlans is GET /platform/subscriptions/hostels (listHostelSubscriptions):
// every hostel's plan as it stands — what it is on, its state, and when the
// paid period, free months, trial or due date run out. The Subscriptions tab
// joins it to the hostel list by hostelId. owed is what the hostel's newest plan
// invoice still lacks, read over every invoice: the page used to take it from the
// ledger's newest 500, so a hostel that stopped paying long ago showed nothing owed.
func (p *Platform) hostelPlans(c *gin.Context) {
	var rows []struct {
		HostelID         bson.ObjectID `bson:"hostelId"`
		PlanID           *string       `bson:"planId"`
		PlanName         *string       `bson:"planName"`
		Status           string        `bson:"status"`
		Cycle            *string       `bson:"cycle"`
		Lifetime         bool          `bson:"lifetime"`
		CurrentPeriodEnd *time.Time    `bson:"currentPeriodEnd"`
		DueBy            *time.Time    `bson:"dueBy"`
		FreeUntil        *time.Time    `bson:"freeUntil"`
		TrialEndsAt      *time.Time    `bson:"trialEndsAt"`
	}
	cur, err := p.db().Collection("hostelsubscriptions").Find(c, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	if err == nil {
		err = cur.All(c, &rows)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	owed, err := p.owedByHostel(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out := make([]ordered.Map, 0, len(rows))
	for _, r := range rows {
		if r.Status == "" {
			r.Status = "PENDING_SELECTION" // the schema default, for a row written without it
		}
		out = append(out, ordered.Map{
			{Key: "currentPeriodEnd", Value: isoNil(r.CurrentPeriodEnd)},
			{Key: "cycle", Value: orNil(r.Cycle)},
			{Key: "dueBy", Value: isoNil(r.DueBy)},
			{Key: "freeUntil", Value: isoNil(r.FreeUntil)},
			{Key: "hostelId", Value: r.HostelID.Hex()},
			{Key: "lifetime", Value: r.Lifetime},
			{Key: "owed", Value: owed[r.HostelID]},
			{Key: "planId", Value: orNil(r.PlanID)},
			{Key: "planName", Value: orNil(r.PlanName)},
			{Key: "status", Value: r.Status},
			{Key: "trialEndsAt", Value: isoNil(r.TrialEndsAt)},
		})
	}
	httpx.OK(c, ordered.Map{{Key: "subscriptions", Value: out}}, "Hostel plans loaded")
}

// owedByHostel is each hostel's newest plan invoice's shortfall: its amount less
// its settled payments, never below zero, and nothing on a void invoice.
func (p *Platform) owedByHostel(ctx context.Context) (map[bson.ObjectID]int64, error) {
	cur, err := p.db().Collection("subscriptioninvoices").Aggregate(ctx, bson.A{
		bson.D{{Key: "$match", Value: bson.D{{Key: "hostelId", Value: bson.D{{Key: "$type", Value: "objectId"}}}, {Key: "kind", Value: bson.D{{Key: "$nin", Value: bson.A{plans.KindNative, plans.KindNativeSetup}}}}}}},
		bson.D{{Key: "$project", Value: bson.D{{Key: "hostelId", Value: 1}, {Key: "createdAt", Value: 1}, {Key: "amount", Value: 1}, {Key: "status", Value: 1}}}},
		// _id breaks createdAt ties, so "newest" is one invoice every time.
		bson.D{{Key: "$sort", Value: bson.D{{Key: "hostelId", Value: 1}, {Key: "createdAt", Value: -1}, {Key: "_id", Value: -1}}}},
		bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$hostelId"}, {Key: "invoice", Value: bson.D{{Key: "$first", Value: "$_id"}}},
			{Key: "amount", Value: bson.D{{Key: "$first", Value: "$amount"}}}, {Key: "status", Value: bson.D{{Key: "$first", Value: "$status"}}}}}},
		bson.D{{Key: "$lookup", Value: bson.D{{Key: "from", Value: "subscriptionpayments"}, {Key: "localField", Value: "invoice"}, {Key: "foreignField", Value: "invoiceId"},
			{Key: "pipeline", Value: bson.A{bson.D{{Key: "$match", Value: bson.D{{Key: "status", Value: "SETTLED"}}}}, bson.D{{Key: "$project", Value: bson.D{{Key: "amount", Value: 1}}}}}}, {Key: "as", Value: "settled"}}}},
		bson.D{{Key: "$project", Value: bson.D{{Key: "owed", Value: bson.D{{Key: "$cond", Value: bson.A{
			bson.D{{Key: "$eq", Value: bson.A{"$status", "VOID"}}}, 0,
			bson.D{{Key: "$max", Value: bson.A{0, bson.D{{Key: "$subtract", Value: bson.A{bson.D{{Key: "$ifNull", Value: bson.A{"$amount", 0}}}, bson.D{{Key: "$sum", Value: "$settled.amount"}}}}}}}},
		}}}}}}},
	})
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID   bson.ObjectID `bson:"_id"`
		Owed int64         `bson:"owed"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := make(map[bson.ObjectID]int64, len(rows))
	for _, r := range rows {
		out[r.ID] = r.Owed
	}
	return out, nil
}
