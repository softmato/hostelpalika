package ledger

import (
	"context"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// The owner's table (2026-12-16), as rent-change.test.ts has it: a cut reaches every
// bill, a rise leaves a bill with money on it alone unless the hostel asks.
func TestApplyRentChange(t *testing.T) {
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
	db := client.Database("hostelpalika_rentchange_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()
	e := &Engine{DB: db}
	period, err := bs.PeriodOf(time.Now())
	if err != nil {
		t.Fatal(err)
	}
	put := func(coll string, doc bson.M) {
		t.Helper()
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(coll, err)
		}
	}
	card := func(rent float64) *finance.Schedule {
		id := bson.NewObjectID()
		room := "FOUR_SHARING"
		put("feeschedules", bson.M{"_id": id, "rates": bson.A{bson.M{"roomType": room, "monthlyAmount": rent}}})
		return &finance.Schedule{ID: id, Rates: []finance.Rate{{RoomType: &room, MonthlyAmount: &rent}}}
	}

	for _, c := range []struct {
		rent                     float64
		paid, used               int64
		include                  bool
		total, due, credit, back int64
		kept                     bool
	}{
		{rent: 9000, total: 9000, due: 9000},
		{rent: 11000, total: 11000, due: 11000},
		{rent: 9000, paid: 6000, total: 9000, due: 3000},
		{rent: 11000, paid: 6000, total: 10000, due: 4000, kept: true},
		{rent: 9000, paid: 10000, total: 9000, credit: 1000},
		{rent: 11000, paid: 10000, total: 10000, kept: true},
		{rent: 11000, paid: 10000, include: true, total: 11000, due: 1000},
		// Credit already used on the bill that a cheaper rent no longer needs goes back.
		{rent: 9000, used: 10000, total: 0, credit: 1000, back: 1000},
	} {
		hostel, resident, invoice := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
		previous := card(10000)
		put("residents", bson.M{"_id": resident, "hostelId": hostel, "isDeleted": false, "status": "ACTIVE", "roomType": "FOUR_SHARING", "firstName": "Asha", "lastName": "Rai",
			"moveInDate": time.Now().AddDate(-1, 0, 0)})
		lines := bson.A{bson.M{"amount": 10000, "basis": "SCHEDULE", "description": "Monthly rent", "feeScheduleId": previous.ID}}
		if c.used > 0 {
			lines = append(lines, bson.M{"amount": -c.used, "basis": "CREDIT", "description": "Credit from earlier overpayment"})
			put("creditbalances", bson.M{"hostelId": hostel, "residentId": resident, "amount": -c.used,
				"entries": bson.A{bson.M{"amount": c.used, "kind": "APPLIED", "invoiceId": invoice, "idempotencyKey": "apply:" + invoice.Hex()}}})
		}
		put("invoices", bson.M{"_id": invoice, "hostelId": hostel, "residentId": resident, "kind": "MONTHLY_RENT", "period": period, "status": "OPEN", "lines": lines, "totalAmount": 10000 - c.used})
		if c.paid > 0 {
			put("invoicebalances", bson.M{"invoiceId": invoice, "settledAmount": c.paid})
			put("paymentevents", bson.M{"hostelId": hostel, "residentId": resident, "invoiceId": invoice, "amount": c.paid, "direction": "CREDIT", "status": "SETTLED", "idempotencyKey": invoice.Hex()})
		}

		rows, err := e.ApplyRentChange(ctx, hostel, card(c.rent), previous, c.include, nil)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 {
			t.Fatalf("rent %v paid %d: %d rows", c.rent, c.paid, len(rows))
		}
		got := rows[0]
		if got.After != c.total || got.Due != c.due || got.Credit != c.credit || got.Kept != c.kept || got.Name != "Asha Rai" {
			t.Errorf("rent %v paid %d include %v: %+v", c.rent, c.paid, c.include, got)
		}
		var stored struct {
			Total int64    `bson:"totalAmount"`
			Lines []bson.D `bson:"lines"`
		}
		if err := db.Collection("invoices").FindOne(ctx, bson.M{"_id": invoice}).Decode(&stored); err != nil {
			t.Fatal(err)
		}
		var sum int64
		for _, l := range stored.Lines {
			sum += lineAmount(l)
		}
		if stored.Total != c.total || sum != c.total {
			t.Errorf("rent %v paid %d: bill %d, lines %d", c.rent, c.paid, stored.Total, sum)
		}
		if c.back > 0 {
			var bal struct {
				Amount int64 `bson:"amount"`
			}
			if err := db.Collection("creditbalances").FindOne(ctx, balanceFilter(hostel, resident)).Decode(&bal); err != nil {
				t.Fatal(err)
			}
			// 10,000 used before, 9,000 used now.
			if bal.Amount != -(c.used - c.back) {
				t.Errorf("credit balance %d", bal.Amount)
			}
		}
	}
}
