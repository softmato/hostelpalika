package ledger

import (
	"context"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// RestateStay is restateStayBills (docs/PLANS_BRANCHES_SHORT_STAYS.md Phase F).
// Call after a per-day resident's new moveOutDate is saved (check-out moved, or
// checked out). Each stay bill gets one STAY line — the nights it covers now less
// the nights it was raised for, replaced on every change — so it always equals
// nights × rate. A bill left without a night is voided when nothing was paid on
// it, cut to nothing otherwise (paid money becomes credit). A stay now reaching
// into this month is billed for it; later months are the 1st's run.
func (e *Engine) RestateStay(ctx context.Context, r finance.Billable, hostel bson.ObjectID, p *authz.Principal) error {
	if r.DailyRate == nil {
		return nil
	}
	rate := int64(*r.DailyRate)
	cur, err := e.DB.Collection("invoices").Find(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "kind", Value: "MONTHLY_RENT"}, {Key: "residentId", Value: r.ID},
		{Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}}}, options.Find().SetProjection(bson.D{{Key: "lines", Value: 1}, {Key: "period", Value: 1}}))
	if err != nil {
		return err
	}
	var bills []struct {
		ID     bson.ObjectID `bson:"_id"`
		Lines  []bson.D      `bson:"lines"`
		Period *string       `bson:"period"`
	}
	if err := cur.All(ctx, &bills); err != nil {
		return err
	}
	thisMonth, err := bs.PeriodOf(bs.Today(now()))
	if err != nil {
		return err
	}
	billed := false
	for _, b := range bills {
		if b.Period == nil {
			continue
		}
		billed = billed || *b.Period == thisMonth
		var raised int64
		for _, l := range b.Lines {
			basis, _ := lineField(l, "basis").(string)
			adjust, _ := lineField(l, "adjust").(string)
			if basis == "OVERRIDE" && adjust == "" {
				raised += lineAmount(l)
			}
		}
		bounds, err := bs.PeriodBounds(*b.Period)
		if err != nil {
			return err
		}
		stay, ok := finance.StayNights(&r, bounds.Start, bounds.LastDay)
		if !ok {
			if _, err := e.VoidInvoice(ctx, b.ID.Hex(), p, "Stay changed: no night in this month"); err == nil {
				continue
			}
		}
		desc, owed := "Stay changed — no night this month", int64(0)
		if ok {
			desc, owed = "Stay changed — "+finance.StayBasis(stay), rate*int64(stay.Nights)
		}
		if _, _, _, _, err := e.SetAdjustment(ctx, b.ID, "STAY", desc, raised-owed, p); err != nil {
			return err
		}
		if ok {
			if _, err := e.DB.Collection("invoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: b.ID}},
				bson.D{{Key: "$set", Value: bson.D{{Key: "coversFrom", Value: stay.From}, {Key: "coversTo", Value: stay.To}}}}); err != nil {
				return err
			}
		}
	}
	if !billed {
		// Idempotent: a month already billed, or with no night in it, is skipped.
		_, _ = e.RunBillingCycle(ctx, BillingInput{HostelID: hostel, Period: thisMonth, ResidentIDs: bson.A{r.ID}}, p)
	}
	return nil
}
