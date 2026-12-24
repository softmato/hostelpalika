package gateway

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/ledger"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// scriptedFonepay answers "not paid yet" until a reference is marked paid.
type scriptedFonepay struct {
	made int
	paid map[string]int64
	held map[string]bool // numbers Fonepay already has
	drop bool            // makes the QR, then the answer never reaches us
}

func (f *scriptedFonepay) Name() string { return "FONEPAY" }
func (f *scriptedFonepay) CreateIntent(_ context.Context, r IntentRequest) (Intent, error) {
	if f.held[r.Reference] {
		return Intent{}, numberTaken{finance.Err("GATEWAY_VERIFICATION_FAILED", "taken")}
	}
	if f.held == nil {
		f.held = map[string]bool{}
	}
	f.held[r.Reference] = true
	if f.drop {
		return Intent{}, unreachable("Fonepay")
	}
	f.made++
	return Intent{Handoff: ordered.Map{{Key: "kind", Value: "QR"}, {Key: "payload", Value: "QR-" + r.Reference}}, ProviderRef: &r.Reference,
		QR: ordered.Map{{Key: "banks", Value: []ordered.Map{}}, {Key: "payload", Value: "QR-" + r.Reference}}}, nil
}
func (f *scriptedFonepay) Reference(string) string                                    { return "" }
func (f *scriptedFonepay) ParseWebhook(string, map[string]string, Credentials) *Claim { return nil }
func (f *scriptedFonepay) Verify(_ context.Context, _ int64, _ *string, reference string, _ Credentials) (Verification, error) {
	if amount, ok := f.paid[reference]; ok {
		return Verification{Amount: amount, ProviderTxnID: "TXN-" + reference, Status: "SUCCESS"}, nil
	}
	return Verification{Status: "PENDING"}, nil
}

// One bill paid online in two parts, the way a hostel and its residents meet it:
// the resident never comes back to our page, the owner switches the gateway off
// halfway, and a QR is paid after it closed. Everyone allowed to see fees is told.
func TestOnlinePaymentFromQRToReceipt(t *testing.T) {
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
	db := client.Database("hostelpalika_gateway_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()

	id := func() bson.ObjectID { return bson.NewObjectID() }
	hostel, resident, invoice := id(), id(), id()
	owner, feesWarden, otherWarden, payer, feesGuardian, otherGuardian := id(), id(), id(), id(), id(), id()
	clock := time.Now().UTC().Truncate(time.Millisecond)
	put := func(coll string, docs ...any) {
		t.Helper()
		if _, err := db.Collection(coll).InsertMany(ctx, docs); err != nil {
			t.Fatal(coll, err)
		}
	}
	var users []any
	for _, u := range []bson.ObjectID{owner, feesWarden, otherWarden, payer, feesGuardian, otherGuardian} {
		users = append(users, bson.M{"_id": u, "name": "U", "email": u.Hex() + "@x.test"})
	}
	put("users", users...)
	put("hostels", bson.M{"_id": hostel, "name": "H", "ownerId": owner, "referencePrefix": "EDU", "status": "ACTIVE"})
	put("residents", bson.M{"_id": resident, "hostelId": hostel, "userId": payer, "firstName": "Sita", "lastName": "Rai", "status": "ACTIVE", "isDeleted": false})
	put("hostelmembers",
		bson.M{"hostelId": hostel, "userId": feesWarden, "role": "WARDEN", "status": "ACTIVE", "permissions": bson.A{"viewPayments"}},
		bson.M{"hostelId": hostel, "userId": otherWarden, "role": "WARDEN", "status": "ACTIVE", "permissions": bson.A{"manageFood"}})
	for user, sees := range map[bson.ObjectID]bool{feesGuardian: true, otherGuardian: false} {
		access := id()
		put("guardianaccesses", bson.M{"_id": access, "hostelId": hostel, "residentId": resident, "guardianId": id(), "userId": user, "status": "USED"})
		put("guardianpermissions", bson.M{"guardianAccessId": access, "canViewPayments": sees})
	}
	put("invoices", bson.M{"_id": invoice, "hostelId": hostel, "residentId": resident, "referenceCode": "EDU-0001-F", "status": "ISSUED", "totalAmount": int64(12000), "period": "2083-08"})
	put("hostelpaymentprofiles", bson.M{"hostelId": hostel, "gateways": bson.A{bson.M{"provider": "FONEPAY", "accountKind": "MERCHANT", "mode": "SANDBOX", "merchantCode": "T1", "enabledAt": clock.Add(-time.Hour)}}})

	fonepay := &scriptedFonepay{paid: map[string]int64{}}
	notify := &notifications.Service{DB: db}
	log := audit.New(db)
	s := &Service{DB: db, Audit: log, Notify: notify, Ledger: &ledger.Engine{DB: db, Audit: log, Notify: notify}, Now: func() time.Time { return clock },
		Providers: map[string]Provider{"FONEPAY": fonepay}, Sandbox: map[string]config.GatewayCredentials{"FONEPAY": {MerchantCode: "T1", Secret: "x"}}}
	p := &authz.Principal{UserID: payer.Hex(), Role: authz.Resident, HostelIDs: []string{hostel.Hex()}}
	field := func(m ordered.Map, key string) any { v, _ := m.Get(key); return v }
	start := func(part int64) string {
		t.Helper()
		out, err := s.CreateIntent(ctx, p, invoice.Hex(), "FONEPAY", part)
		if err != nil {
			t.Fatal(err)
		}
		return field(out, "reference").(string)
	}
	toldOf := func(title string) []string {
		t.Helper()
		var out []string
		var ids []bson.ObjectID
		if err := db.Collection("notifications").Distinct(ctx, "userId", bson.M{"title": title}).Decode(&ids); err != nil {
			t.Fatal(err)
		}
		for _, u := range ids {
			out = append(out, u.Hex())
		}
		slices.Sort(out)
		return out
	}

	// Two QRs Fonepay made and we never heard about: their numbers are spent, and
	// the bill must still be payable.
	fonepay.drop = true
	for range 2 {
		if _, err := s.CreateIntent(ctx, p, invoice.Hex(), "FONEPAY", 5000); err == nil {
			t.Fatal("a lost answer passed for a QR")
		}
	}
	fonepay.drop = false
	if _, err := s.CreateIntent(ctx, p, invoice.Hex(), "FONEPAY", 12001); err == nil || !strings.Contains(err.Error(), "12,000") {
		t.Fatal("more than is due was accepted:", err)
	}
	first := start(5000)
	if again := start(5000); again != first || fonepay.made != 1 {
		t.Fatalf("a second QR was made for the same amount: %s then %s", first, again)
	}

	// Switched off with the payment under way, and the resident gone from the page.
	setOn := func(at any) {
		if _, err := db.Collection("hostelpaymentprofiles").UpdateOne(ctx, bson.M{"hostelId": hostel}, bson.M{"$set": bson.M{"gateways.0.enabledAt": at}}); err != nil {
			t.Fatal(err)
		}
	}
	setOn(nil)
	if _, err := s.CreateIntent(ctx, p, invoice.Hex(), "FONEPAY", 0); err == nil {
		t.Fatal("a switched-off gateway still took a new payment")
	}
	fonepay.paid[first] = 5000
	clock = clock.Add(5 * time.Second)
	for range 2 { // the second pass must change nothing
		if err := s.WatchOpen(ctx); err != nil {
			t.Fatal(err)
		}
	}
	st, err := s.CheckoutStatus(ctx, p, first)
	if err != nil || field(st, "settled") != true || field(st, "receiptId") == nil || field(st, "qr") != nil {
		t.Fatal("part payment did not settle with a receipt:", st, err)
	}
	want := []string{owner.Hex(), feesWarden.Hex(), feesGuardian.Hex()}
	slices.Sort(want)
	if got := toldOf("Online payment received"); !slices.Equal(got, want) {
		t.Fatalf("told %v, want owner, the fees warden and the fees guardian %v", got, want)
	}
	if got := toldOf("Payment verified"); !slices.Equal(got, []string{payer.Hex()}) {
		t.Fatal("the resident was not told:", got)
	}
	if n, _ := db.Collection("notifications").CountDocuments(ctx, bson.M{}); n != 4 {
		t.Fatalf("%d notices for one payment, want 4", n)
	}

	// The rest is paid at the desk while its QR is open, so that QR stops showing.
	setOn(clock)
	clock = clock.Add(time.Second)
	second := start(0)
	if _, err := db.Collection("invoicebalances").UpdateOne(ctx, bson.M{"invoiceId": invoice}, bson.M{"$set": bson.M{"settledAmount": int64(12000)}}); err != nil {
		t.Fatal(err)
	}
	st, err = s.CheckoutStatus(ctx, p, second)
	if err != nil || field(st, "amount") != int64(7000) || field(st, "status") != "EXPIRED" || field(st, "qr") != nil {
		t.Fatal("a QR for a paid bill still shows:", st, err)
	}

	// Paid anyway from a saved copy: the sweep finds it, so no money is lost.
	fonepay.paid[second] = 7000
	if _, settled, _, err := s.ExpireStale(ctx, 100, clock.Add(defaultIntentTTL+10*time.Minute)); err != nil || settled != 1 {
		t.Fatal("a late payment was not found:", settled, err)
	}
	if n, _ := db.Collection("receipts").CountDocuments(ctx, bson.M{"residentId": resident}); n != 2 {
		t.Fatalf("%d receipts for two payments", n)
	}
}

func TestDueForCheck(t *testing.T) {
	now := time.Now()
	at := func(d time.Duration) *time.Time { v := now.Add(-d); return &v }
	for _, c := range []struct {
		age  time.Duration
		last *time.Time
		want bool
	}{
		{time.Second, nil, false}, {5 * time.Second, nil, true}, {time.Minute, at(2 * time.Second), false}, {time.Minute, at(4 * time.Second), true},
		{10 * time.Minute, at(4 * time.Second), false}, {10 * time.Minute, at(20 * time.Second), true},
	} {
		if got := dueForCheck(&intentRow{CreatedAt: now.Add(-c.age), LastVerifiedAt: c.last}, now); got != c.want {
			t.Errorf("age %v, last %v: %v", c.age, c.last, got)
		}
	}
}
