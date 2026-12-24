package ledger

import (
	"context"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
)

// Joining charges paid in part are changed where they stand: same bill, same payments,
// never below what is paid.
func TestAmendPartPaidBill(t *testing.T) {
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
	db := client.Database("hostelpalika_amend_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()

	hostel, resident, bill := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	insert := func(coll string, doc bson.M) {
		t.Helper()
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
	}
	insert("residents", bson.M{"_id": resident, "hostelId": hostel, "depositAmount": 5000})
	insert("invoices", bson.M{"_id": bill, "hostelId": hostel, "residentId": resident, "period": nil, "referenceCode": "A-1", "status": "PARTIAL", "totalAmount": 7200, "dueDate": time.Now().Add(240 * time.Hour),
		"lines": bson.A{bson.M{"amount": 2200, "basis": "FLAT", "description": "Admission fee"}, bson.M{"amount": 5000, "basis": "FLAT", "description": DepositLine}}})
	insert("paymentevents", bson.M{"_id": bson.NewObjectID(), "invoiceId": bill, "amount": 2000, "direction": "CREDIT", "status": "SETTLED"})

	e := &Engine{DB: db}
	p := &authz.Principal{UserID: bson.NewObjectID().Hex(), HostelIDs: []string{hostel.Hex()}}
	amend := func(amounts ...int64) (*AmendedInvoice, error) {
		return e.AmendInvoice(ctx, bill.Hex(), p, "Agreed at the desk", amounts, nil)
	}
	type stored struct {
		Status string `bson:"status"`
		Total  int64  `bson:"totalAmount"`
		Ref    string `bson:"referenceCode"`
		Lines  bson.A `bson:"lines"`
	}
	read := func() (s stored) {
		t.Helper()
		if err := db.Collection("invoices").FindOne(ctx, bson.M{"_id": bill}).Decode(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}

	if _, err := amend(500, 1000); err == nil || !strings.Contains(err.Error(), "already paid") {
		t.Fatalf("below what is paid: got %v", err)
	}
	if s := read(); s.Total != 7200 {
		t.Fatalf("a refused change wrote %d", s.Total)
	}
	out, err := amend(1000, 3000)
	if err != nil {
		t.Fatal(err)
	}
	if s := read(); out.ReplacedByID != nil || s.Total != 4000 || s.Status != "PARTIAL" || s.Ref != "A-1" || len(s.Lines) != 2 {
		t.Fatalf("got %+v replaced by %v", s, out.ReplacedByID)
	}
	if n, _ := db.Collection("invoices").CountDocuments(ctx, bson.M{}); n != 1 {
		t.Fatalf("%d bills, want the same one", n)
	}
	var r struct {
		Deposit int64 `bson:"depositAmount"`
	}
	if err := db.Collection("residents").FindOne(ctx, bson.M{"_id": resident}).Decode(&r); err != nil || r.Deposit != 3000 {
		t.Fatalf("deposit %d, %v", r.Deposit, err)
	}
	// Down to exactly what is paid closes it, and a paid bill is not changed.
	if _, err := amend(0, 2000); err != nil {
		t.Fatal(err)
	}
	if s := read(); s.Status != "PAID" || len(s.Lines) != 1 {
		t.Fatalf("got %+v", s)
	}
	if _, err := amend(2500); err == nil || !strings.Contains(err.Error(), "fully paid") {
		t.Fatalf("a paid bill: got %v", err)
	}
}
