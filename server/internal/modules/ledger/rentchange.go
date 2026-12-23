package ledger

import (
	"context"
	"errors"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/background"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/money"
)

// RentBillChange is what a rent change did to one resident's raised bill.
type RentBillChange struct {
	After  int64 `json:"after"`
	Before int64 `json:"before"`
	// Credit is what was paid beyond the new total, carried to the next bill.
	Credit int64 `json:"credit"`
	Due    int64 `json:"due"`
	// Kept is a rise left off because the bill already had money on it.
	Kept       bool   `json:"kept"`
	Name       string `json:"name"`
	Period     string `json:"period"`
	ResidentID string `json:"residentId"`
}

func isRent(l bson.D) bool {
	b, _ := lineField(l, "basis").(string)
	return b == "SCHEDULE" || b == "MANUAL"
}

func percentOf(l bson.D) int64 {
	switch n := lineField(l, "concessionPercent").(type) {
	case int32:
		return int64(n)
	case int64:
		return n
	case float64:
		return int64(n)
	}
	return 0
}

func withAmount(l bson.D, amount int64) bson.D {
	out := append(bson.D{}, l...)
	for i := range out {
		if out[i].Key == "amount" {
			out[i].Value = JSInt(amount)
		}
	}
	return out
}

// ApplyRentChange is applyRentChange (rent-change.ts): a from-today rent change on
// the bills already raised. A cut reaches everybody; a rise skips bills with money
// on them unless includePaid. The difference is its own RENT_CHANGE line.
func (e *Engine) ApplyRentChange(ctx context.Context, hostel bson.ObjectID, next, previous *finance.Schedule, includePaid bool, p *authz.Principal) ([]RentBillChange, error) {
	out := []RentBillChange{}
	month, err := bs.PeriodOf(time.Now())
	if err != nil {
		return out, err
	}
	cur, err := e.DB.Collection("invoices").Find(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "kind", Value: "MONTHLY_RENT"}, {Key: "period", Value: bson.D{{Key: "$gte", Value: month}}},
		{Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"OPEN", "PARTIAL", "PAID", "OVERDUE"}}}}})
	if err != nil {
		return out, err
	}
	var invoices []struct {
		ID       bson.ObjectID `bson:"_id"`
		Resident bson.ObjectID `bson:"residentId"`
		Lines    []bson.D      `bson:"lines"`
		Period   string        `bson:"period"`
		Total    int64         `bson:"totalAmount"`
	}
	if err := cur.All(ctx, &invoices); err != nil || len(invoices) == 0 {
		return out, err
	}
	ids, cardIDs := bson.A{}, bson.A{}
	for _, inv := range invoices {
		ids = append(ids, inv.Resident)
		for _, l := range inv.Lines {
			if id, ok := lineField(l, "feeScheduleId").(bson.ObjectID); ok {
				cardIDs = append(cardIDs, id)
			}
		}
	}
	rows, err := e.BillableResidents(ctx, hostel, month, ids)
	if err != nil {
		return out, err
	}
	residents := map[bson.ObjectID]*billableRow{}
	for i := range rows {
		residents[rows[i].ID] = &rows[i]
	}
	names := map[bson.ObjectID]string{}
	ncur, err := e.DB.Collection("residents").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find().SetProjection(bson.D{{Key: "firstName", Value: 1}, {Key: "lastName", Value: 1}}))
	if err != nil {
		return out, err
	}
	var named []struct {
		ID    bson.ObjectID `bson:"_id"`
		First string        `bson:"firstName"`
		Last  string        `bson:"lastName"`
	}
	if err := ncur.All(ctx, &named); err != nil {
		return out, err
	}
	for _, n := range named {
		names[n.ID] = strings.TrimSpace(n.First + " " + n.Last)
	}
	ccur, err := e.DB.Collection("feeschedules").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: cardIDs}}}})
	if err != nil {
		return out, err
	}
	var cardRows []finance.Schedule
	if err := ccur.All(ctx, &cardRows); err != nil {
		return out, err
	}
	cards := map[bson.ObjectID]*finance.Schedule{}
	for i := range cardRows {
		cards[cardRows[i].ID] = &cardRows[i]
	}

	// price is this resident's bill and monthly rent on a card; ok is false when the
	// card does not price them or a special fee does.
	price := func(r *billableRow, card *finance.Schedule, period string) (bill, monthly int64, ok bool, err error) {
		ch, cerr := finance.MonthlyCharge(&r.Billable, card, nil, 0)
		if cerr != nil || ch.Basis == "OVERRIDE" {
			return 0, 0, false, nil
		}
		leaves, err := billedMoveOut(r, period)
		if err != nil {
			return 0, 0, false, err
		}
		bounds, err := finance.ResidentBounds(&r.Billable, period)
		if err != nil {
			return 0, 0, false, err
		}
		amt, err := finance.ComputeInvoiceAmount(ch.Amount, r.BillStart(), leaves, bounds)
		return amt.Amount, ch.Amount, err == nil, err
	}

	var me bson.ObjectID
	if p != nil {
		me, _ = bson.ObjectIDFromHex(p.UserID)
	}
	// change does one bill; nil, nil = nothing to change on it.
	change := func(i int) (*RentBillChange, error) {
		inv := invoices[i]
		r := residents[inv.Resident]
		var rent bson.D
		skip := r == nil
		for _, l := range inv.Lines {
			adjust, _ := lineField(l, "adjust").(string)
			if b, _ := lineField(l, "basis").(string); b == "OVERRIDE" || adjust == "MOVE_OUT" || adjust == "WRITE_OFF" {
				skip = true
			}
			if rent == nil && adjust == "" && isRent(l) {
				rent = l
			}
		}
		if skip || rent == nil {
			return nil, nil
		}
		orig := previous
		if id, ok := lineField(rent, "feeScheduleId").(bson.ObjectID); ok && cards[id] != nil {
			orig = cards[id]
		}
		wasBill, wasMonthly, ok, err := price(r, orig, inv.Period)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, nil
		}
		nowBill, nowMonthly, ok, err := price(r, next, inv.Period)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, nil
		}

		delta := nowBill - wasBill
		kept := []bson.D{}
		var discountLine bson.D
		var base, keptSum, appliedSum int64
		applied := -1 // the first "credit already used" line in kept
		for _, l := range inv.Lines {
			adjust, _ := lineField(l, "adjust").(string)
			if percentOf(l) != 0 {
				discountLine = l
				continue
			}
			if adjust == "RENT_CHANGE" {
				continue
			}
			amount := lineAmount(l)
			switch b, _ := lineField(l, "basis").(string); {
			case b == "SCHEDULE" || b == "MANUAL":
				base += amount
			case b == "CREDIT" && adjust == "":
				appliedSum += amount
				if applied < 0 {
					applied = len(kept)
				}
			}
			keptSum += amount
			kept = append(kept, l)
		}
		base += delta
		var discount int64
		if pc := percentOf(discountLine); pc != 0 {
			discount = min(base-DiscountRent(base, pc), max(base+appliedSum, 0))
		}
		raw := keptSum + delta - discount
		var released int64
		if applied >= 0 {
			released = min(max(-raw, 0), -lineAmount(kept[applied]))
		}
		after := raw + released
		if after == inv.Total && released == 0 {
			return nil, nil
		}

		var bal struct {
			Settled int64 `bson:"settledAmount"`
		}
		if err := e.DB.Collection("invoicebalances").FindOne(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}}).Decode(&bal); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			return nil, err
		}
		row := RentBillChange{Before: inv.Total, Name: names[inv.Resident], Period: inv.Period, ResidentID: inv.Resident.Hex()}
		if after > inv.Total && !includePaid {
			paidOn := bal.Settled > 0 || applied >= 0
			if !paidOn {
				n, err := e.DB.Collection("paymentevents").CountDocuments(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}, {Key: "status", Value: "PENDING"}}, options.Count().SetLimit(1))
				if err != nil {
					return nil, err
				}
				paidOn = n > 0
			}
			if paidOn {
				row.After, row.Due, row.Kept = inv.Total, max(inv.Total-bal.Settled, 0), true
				return &row, nil
			}
		}

		if released > 0 {
			kept[applied] = withAmount(kept[applied], lineAmount(kept[applied])+released)
		}
		lines := kept
		if delta != 0 {
			lines = append(lines, bson.D{{Key: "description", Value: rentChangeText(wasMonthly, nowMonthly)}, {Key: "bedType", Value: nil}, {Key: "amount", Value: JSInt(delta)}, {Key: "basis", Value: "SCHEDULE"}, {Key: "adjust", Value: "RENT_CHANGE"}})
		}
		if discountLine != nil && discount > 0 {
			lines = append(lines, withAmount(discountLine, -discount))
		}
		if _, err := e.DB.Collection("invoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: inv.ID}}, bson.D{{Key: "$set", Value: bson.D{{Key: "lines", Value: lines}, {Key: "totalAmount", Value: JSInt(after)}, {Key: "updatedAt", Value: now()}}},
			{Key: "$inc", Value: bson.D{{Key: "__v", Value: 1}}}}); err != nil {
			return nil, err
		}
		rebuilt, err := e.RecomputeInvoiceBalance(ctx, inv.ID)
		if err != nil {
			return nil, err
		}
		credit := max(rebuilt.SettledAmount-after, 0)
		if released > 0 {
			if err := e.releaseAppliedCredit(ctx, hostel, inv.Resident, inv.ID, released); err != nil {
				return nil, err
			}
		}
		if _, err := e.SetConcessionCredit(ctx, hostel, inv.Resident, inv.ID, credit, "rent", "Rent changed, already paid"); err != nil {
			return nil, err
		}
		if p != nil && e.Audit != nil {
			if err := e.Audit.WriteFinance(ctx, me, string(p.Role), audit.Finance{Action: "RENT_CHANGE_ON_BILL", AmountAfter: after, AmountBefore: inv.Total, EntityID: inv.ID.Hex(), EntityType: "Invoice",
				HostelID: hostel, InvoiceID: inv.ID.Hex(), Reason: "Rent changed from Rs " + money.GroupUS(wasMonthly) + " to Rs " + money.GroupUS(nowMonthly), Source: "FEE_SCHEDULE_EDITOR"}); err != nil {
				return nil, err
			}
		}
		row.After, row.Credit, row.Due = after, credit+released, max(after-rebuilt.SettledAmount, 0)
		return &row, nil
	}
	// Residents side by side, six trips over the border a bill (MV-3); one resident's
	// bills in turn, as they share a credit balance.
	changed, errs := make([]*RentBillChange, len(invoices)), make([]error, len(invoices))
	bills := map[bson.ObjectID][]int{}
	for i, inv := range invoices {
		bills[inv.Resident] = append(bills[inv.Resident], i)
	}
	var work []func()
	for _, mine := range bills {
		work = append(work, func() {
			for _, i := range mine {
				changed[i], errs[i] = change(i)
			}
		})
	}
	background.Parallel(ctx, work...)
	for i := range invoices {
		if changed[i] != nil {
			out = append(out, *changed[i])
		}
	}
	if err := errors.Join(errs...); err != nil {
		return out, err
	}
	return out, nil
}

func rentChangeText(was, is int64) string {
	return "Rent changed from Rs " + money.GroupUS(was) + " to Rs " + money.GroupUS(is) + " a month"
}
