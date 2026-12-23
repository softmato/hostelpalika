package ledger

import (
	"context"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
)

// MV-5: money sent for a bill that was cancelled goes to the bill that replaced it,
// through any number of changes, or to no bill at all. MV-6: Rs 0 is paid.
func TestFollowCancelledBill(t *testing.T) {
	if billStatus(0) != "PAID" || billStatus(-5) != "PAID" || billStatus(1) != "OPEN" {
		t.Fatal("a bill of Rs 0 is paid, any other is open")
	}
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
	db := client.Database("hostelpalika_cancelledbill_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()

	bill := func(status string, to *bson.ObjectID) *bson.ObjectID {
		id := bson.NewObjectID()
		if _, err := db.Collection("invoices").InsertOne(ctx, bson.M{"_id": id, "status": status, "amendedToId": to}); err != nil {
			t.Fatal(err)
		}
		return &id
	}
	live := bill("OPEN", nil)
	second := bill("VOID", live)
	for name, c := range map[string]struct{ sent, want *bson.ObjectID }{
		"still stands":  {live, live},
		"changed twice": {bill("VOID", second), live},
		"just gone":     {bill("VOID", nil), nil},
	} {
		sent := *c.sent
		ev := &Event{ID: bson.NewObjectID(), InvoiceID: &sent}
		if _, err := db.Collection("paymentevents").InsertOne(ctx, bson.M{"_id": ev.ID, "invoiceId": sent}); err != nil {
			t.Fatal(err)
		}
		if err := (&Engine{DB: db}).followCancelledBill(ctx, ev); err != nil {
			t.Fatal(name, err)
		}
		var stored struct {
			InvoiceID *bson.ObjectID `bson:"invoiceId"`
		}
		if err := db.Collection("paymentevents").FindOne(ctx, bson.M{"_id": ev.ID}).Decode(&stored); err != nil {
			t.Fatal(err)
		}
		for _, got := range []*bson.ObjectID{ev.InvoiceID, stored.InvoiceID} {
			if (got == nil) != (c.want == nil) || (got != nil && *got != *c.want) {
				t.Errorf("%s: settled on %v, want %v", name, got, c.want)
			}
		}
	}

	// The nightly sweep closes only what has nothing to pay, whoever's it is.
	here, there := bson.NewObjectID(), bson.NewObjectID()
	add := func(hostel bson.ObjectID, status string, total int) bson.ObjectID {
		id := bson.NewObjectID()
		if _, err := db.Collection("invoices").InsertOne(ctx, bson.M{"_id": id, "hostelId": hostel, "status": status, "totalAmount": total}); err != nil {
			t.Fatal(err)
		}
		return id
	}
	want := map[bson.ObjectID]string{add(here, "OPEN", 0): "PAID", add(here, "OVERDUE", 0): "PAID", add(here, "OPEN", 1): "OPEN", add(here, "VOID", 0): "VOID", add(here, "WRITTEN_OFF", 0): "WRITTEN_OFF"}
	other := add(there, "OPEN", 0)
	want[other] = "OPEN"
	for _, only := range []*bson.ObjectID{&here, nil} {
		if only == nil {
			want[other] = "PAID"
		}
		if err := (&Engine{DB: db}).CloseNothingToPay(ctx, only); err != nil {
			t.Fatal(err)
		}
		for id, status := range want {
			var got struct {
				Status string `bson:"status"`
			}
			if err := db.Collection("invoices").FindOne(ctx, bson.M{"_id": id}).Decode(&got); err != nil {
				t.Fatal(err)
			}
			if got.Status != status {
				t.Errorf("sweep of %v: a bill is %s, want %s", only, got.Status, status)
			}
		}
	}
}
