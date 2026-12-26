package nativebranding

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/softmato"
)

// Native Branding's money: what is billed, what a payment moves, who is told, and that the
// hostel's own plan never feels any of it.
func TestNativeBilling(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativebilltest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		doc["_id"] = id
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return id
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	at := func(day string) time.Time {
		v, err := time.Parse(time.RFC3339, day)
		must(err)
		return v
	}
	_, err = db.Collection("subscriptioninvoices").Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "hostelId", Value: 1}, {Key: "kind", Value: 1}},
		Options: options.Index().SetUnique(true).SetPartialFilterExpression(bson.D{{Key: "planId", Value: "native-branding"}, {Key: "status", Value: "OPEN"}})})
	must(err)

	super := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE"})
	owner := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE", "email": "owner@wow.test", "name": "Wow Owner"})
	partner := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE", "email": "partner@wow.test"})
	resident := insert("users", bson.M{"role": "RESIDENT", "status": "ACTIVE", "email": "resident@wow.test"})
	main := insert("hostels", bson.M{"name": "Wow Residency", "slug": "wow-residency", "ownerId": owner, "status": "PUBLISHED", "isDeleted": false})
	branch := insert("hostels", bson.M{"name": "Wow Two", "slug": "wow-two", "ownerId": owner, "parentHostelId": main, "status": "PUBLISHED", "isDeleted": false})
	for _, u := range []bson.ObjectID{owner, partner} {
		insert("hostelmembers", bson.M{"hostelId": main, "userId": u, "role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	}
	insert("hostelmembers", bson.M{"hostelId": main, "userId": resident, "role": "RESIDENT", "status": "ACTIVE"})
	planEnd := time.Now().UTC().AddDate(0, 5, 0).Truncate(time.Millisecond)
	sub := insert("hostelsubscriptions", bson.M{"hostelId": main, "status": "ACTIVE", "source": "PUBLIC", "planId": "go", "planName": "Go", "cycle": "annual", "cycleMonths": 12, "cycleTotal": 9000, "currentPeriodEnd": planEnd})

	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role, hostelIDs ...string) string {
		t.Helper()
		s, err := tokens.SignAccess(auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex(), HostelIDs: hostelIDs})
		must(err)
		return s
	}
	asSuper, asOwner, asPartner := token(super, authz.Superadmin), token(owner, authz.HostelAdmin, branch.Hex()), token(partner, authz.HostelAdmin, main.Hex())

	now := time.Now().UTC()
	log, site := audit.New(db), platformconfig.New(db)
	svc := &billing.Service{DB: db, Config: site, Audit: log, SiteURL: "https://hostelpalika.test", Mail: email.NewSender("", "", "", nil)}
	settler := &billing.Settler{Service: svc, Now: func() time.Time { return now }}
	guards := authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)
	router := gin.New()
	router.ContextWithFallback = true
	v1 := router.Group("/api/v1")
	(&Handler{DB: db, Guards: guards, Audit: log, Billing: svc, Now: func() time.Time { return now }}).Register(v1)
	(&billing.Admin{Service: svc, Guards: guards, Audit: log}).Register(v1)
	(&platformconfig.Admin{Config: site, DB: db, Guards: guards, Audit: log, Now: func() time.Time { return now }}).Register(v1)
	call := func(method, path, tok, body string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s %s = %d %s, want %d", method, path, body, w.Code, w.Body, want)
		}
		var out map[string]any
		must(json.Unmarshal(w.Body.Bytes(), &out))
		if d, ok := out["data"].(map[string]any); ok {
			return d
		}
		return out
	}
	desk := "/platform/native-brands"
	one := desk + "/" + main.Hex()
	bill := func(path, tok, body string, want int) map[string]any {
		t.Helper()
		out, _ := call("POST", path, tok, body, want)["bill"].(map[string]any)
		return out
	}
	row := func() nativebrand.Row {
		t.Helper()
		var r nativebrand.Row
		must(db.Collection(nativebrand.Collection).FindOne(ctx, bson.M{"hostelId": main}).Decode(&r))
		return r
	}
	put := func(set bson.M) {
		t.Helper()
		_, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": main}, bson.M{"$set": set})
		must(err)
		nativebrand.For(db).Forget()
	}
	// pay settles a bill the way the webhook (claimed nil) or our check of a proof does.
	pay := func(number string, claimed *time.Time) {
		t.Helper()
		var inv struct {
			ID     bson.ObjectID `bson:"_id"`
			Amount int64         `bson:"amount"`
		}
		must(db.Collection("subscriptioninvoices").FindOne(ctx, bson.M{"invoiceNumber": number}).Decode(&inv))
		doc := bson.M{"amount": inv.Amount, "hostelId": main, "invoiceId": inv.ID, "subscriptionId": sub, "status": "PENDING", "method": "SOFTMATO"}
		if claimed != nil {
			doc["status"], doc["method"], doc["claimedAt"] = "IN_REVIEW", "MANUAL", *claimed
		}
		id := insert("subscriptionpayments", doc)
		_, err := settler.SettlePayment(ctx, id, billing.SettleOptions{})
		must(err)
		// Delivered twice: nothing moves again.
		before := row().Period
		_, err = settler.SettlePayment(ctx, id, billing.SettleOptions{})
		must(err)
		if after := row().Period; !same(before.End, after.End) {
			t.Fatalf("a second delivery moved the end from %v to %v", before.End, after.End)
		}
	}
	planUntouched := func(when string) {
		t.Helper()
		var s struct {
			Status, PlanID   string
			CurrentPeriodEnd time.Time `bson:"currentPeriodEnd"`
		}
		must(db.Collection("hostelsubscriptions").FindOne(ctx, bson.M{"_id": sub}).Decode(&s))
		state, err := svc.State(ctx, main)
		must(err)
		if s.Status != "ACTIVE" || !s.CurrentPeriodEnd.Equal(planEnd) || state.Invoice != nil || state.Outstanding != 0 {
			t.Fatalf("%s, the plan: %+v, its bill %+v", when, s, state.Invoice)
		}
		if h, err := svc.History(ctx, main, true); err != nil || h.Plan == nil || h.Plan.AmountDue != 0 {
			t.Fatalf("%s, the plan's own dues: %+v %v", when, h.Plan, err)
		}
	}

	// The list price is copied when a brand starts. Changing it later moves nobody.
	call("POST", desk, asSuper, `{"hostelId":"`+main.Hex()+`","slug":"wow"}`, 200)
	raw, err := site.Section(ctx, "plans")
	must(err)
	b, err := json.Marshal(raw)
	must(err)
	var section bson.M
	must(json.Unmarshal(b, &section))
	// A web portal that costs nothing is not saved, and a list saved like that before is still read.
	section["native"] = bson.M{"annual": 60_000, "halfYearly": 33_000, "monthly": 6_000, "setup": 25_000}
	free, err := json.Marshal(section)
	must(err)
	if got := call("PUT", "/platform/site-config/plans", asSuper, string(free), 422)["errorCode"]; got != "INVALID_SITE_CONFIG" {
		t.Fatalf("a free web portal: %v", got)
	}
	saved := insert("platformsettings", bson.M{"key": "plans", "value": section})
	site.Invalidate()
	if old, err := svc.NativeList(ctx); err != nil || old.Annual != 60_000 {
		t.Fatalf("the old list reads as %+v %v", old, err)
	}
	section["native"] = bson.M{"annual": 200_000, "halfYearly": 110_000, "monthly": 20_000, "setup": 50_000}
	_, err = db.Collection("platformsettings").UpdateOne(ctx, bson.M{"_id": saved}, bson.M{"$set": bson.M{"value": section}})
	must(err)
	site.Invalidate() // what saving the page does
	list, err := svc.NativeList(ctx)
	must(err)
	if want := (plans.NativePrice{Annual: 100_000, HalfYearly: 55_000, Monthly: 10_000, Setup: 35_000}); list.Monthly != 20_000 || row().Price != want {
		t.Fatalf("list %+v, this client %+v", list, row().Price)
	}
	// What one client agreed can be changed for that client.
	call("PATCH", one, asSuper, `{"price":{"monthly":0}}`, 422)
	call("PATCH", one, asSuper, `{"price":{"annual":90000},"name":"Wow Residency"}`, 200)

	// Setup: two halves, never more, and never two open at once.
	first := bill(one+"/bills", asSuper, `{"kind":"setup"}`, 200)
	if again := bill(one+"/bills", asSuper, `{"kind":"setup"}`, 200); first["amount"] != 17_500.0 || again["invoiceNumber"] != first["invoiceNumber"] {
		t.Fatalf("first half %v, again %v", first, again)
	}
	// Another price: the open bill is made again. With money on its way it stays.
	setup := func(price string, want float64) {
		t.Helper()
		call("PATCH", one, asSuper, `{"price":{"setup":`+price+`}}`, 200)
		if first = bill(one+"/bills", asSuper, `{"kind":"setup"}`, 200); first["amount"] != want {
			t.Fatalf("setup at %s asks %v, want %v", price, first["amount"], want)
		}
	}
	setup("30000", 15_000)
	// They cannot pay half first: another amount, or nothing until they have tried it.
	call("PATCH", one, asSuper, `{"setupFirst":4000}`, 200)
	if first = bill(one+"/bills", asSuper, `{"kind":"setup"}`, 200); first["amount"] != 4_000.0 {
		t.Fatalf("a smaller first payment asks %v", first["amount"])
	}
	call("PATCH", one, asSuper, `{"setupFirst":0}`, 200)
	if got := call("POST", one+"/bills", asSuper, `{"kind":"setup"}`, 409)["errorCode"]; got != "NATIVE_SETUP_LATER" {
		t.Fatalf("nothing first, and still %v", got)
	}
	call("PATCH", one, asSuper, `{"setupFirst":-1}`, 422)
	call("PATCH", one, asSuper, `{"setupFirst":null}`, 200)
	setup("35000", 17_500)
	planUntouched("setup owed")
	for _, x := range []struct {
		waits string
		then  bson.M
	}{{"MAIL_NOT_READY", bson.M{"mail.domain": "mail.wow.test", "mail.status": "ACTIVE"}}, {"ADDRESS_NOT_READY", bson.M{"web.host": "portal.wow.test", "web.status": "ACTIVE"}},
		{"AGREEMENT_NOT_SIGNED", bson.M{"agreement.signedAt": now}}, {"NATIVE_SETUP_UNPAID", bson.M{}}} {
		if got := call("POST", one+"/go-live", asSuper, `{}`, 409)["errorCode"]; got != x.waits {
			t.Fatalf("going live waits for %v, want %s", got, x.waits)
		}
		if len(x.then) > 0 {
			put(x.then)
		}
	}
	pay(first["invoiceNumber"].(string), nil)
	second := bill(one+"/bills", asSuper, `{"kind":"setup"}`, 200)
	if second["amount"] != 17_500.0 || second["invoiceNumber"] == first["invoiceNumber"] {
		t.Fatalf("second half %v", second)
	}
	pay(second["invoiceNumber"].(string), nil)
	bill(one+"/bills", asSuper, `{"kind":"setup"}`, 409)

	// Nobody pays for a period before the go-live day.
	bill(one+"/bills", asSuper, `{"kind":"period","cycle":"monthly"}`, 409)
	offered := func() bool {
		list, err := svc.Addons(ctx, main)
		must(err)
		return slices.ContainsFunc(list, func(a billing.AddonRow) bool { return a.Slug == billing.BrandingService })
	}
	if !offered() {
		t.Fatal("Custom Branding is not offered before Native Branding shows")
	}
	now = at("2026-12-31T06:00:00Z") // 16 Poush 2083
	put(bson.M{"android.storeUrl": "https://play.google.com/store/apps/details?id=com.softmato.wow"})
	call("POST", one+"/go-live", asSuper, `{}`, 200)
	call("POST", one+"/go-live", asSuper, `{}`, 409)
	end := row().Period.End
	if want, _ := bs.MonthsEnd(now, 1); !end.Equal(want) || *row().Period.Cycle != "monthly" {
		t.Fatalf("first period ends %v, want %v", end, want)
	}
	// It is billed that day, and may be paid for 7 days: another length moves the end, never the start.
	live, by := now, bs.DayEnd(now, 7)
	period := bill(one+"/bills", asSuper, `{"kind":"period","cycle":"monthly"}`, 200)
	if r := row(); period["amount"] != 10_000.0 || period["dueAt"] == nil || !r.Period.PayBy.Equal(by) || r.Status(by).State != nativebrand.Live || r.Status(by.Add(time.Second)).State != nativebrand.Off {
		t.Fatalf("the first period: %v %+v", period, r.Period)
	}
	was := row()
	now = by.Add(time.Hour) // too late: it starts on the day it is paid
	pay(bill(one+"/bills", asSuper, `{"kind":"period","cycle":"monthly"}`, 200)["invoiceNumber"].(string), nil)
	if r, want := row(), now; !r.Period.Start.Equal(want.Truncate(time.Millisecond)) || r.Period.PayBy != nil {
		t.Fatalf("paid late: %+v", r.Period)
	}
	_, err = db.Collection("subscriptioninvoices").DeleteMany(ctx, bson.M{"kind": "NATIVE"})
	must(err)
	_, err = db.Collection("subscriptionpayments").DeleteMany(ctx, bson.M{"settledAt": now})
	must(err)
	put(bson.M{"period": was.Period})
	now = live.AddDate(0, 0, 5)
	period = bill(one+"/bills", asSuper, `{"kind":"period","cycle":"monthly"}`, 200)
	pay(period["invoiceNumber"].(string), nil)
	if r := row(); !r.Period.Start.Equal(*was.Period.Start) || !r.Period.End.Equal(*end) || r.Period.PayBy != nil {
		t.Fatalf("paid in time: %+v", r.Period)
	}
	planUntouched("live")
	// It includes Custom Branding: nobody buys that beside it.
	put(bson.M{"period.end": time.Now().AddDate(0, 1, 0)}) // the list reads the real clock
	if offered() {
		t.Fatal("Custom Branding is offered beside Native Branding")
	}
	put(bson.M{"period.end": end})

	// These bills and receipts are the owner's alone, on the pages all staff open.
	var paid struct {
		ReceiptNumber string `bson:"receiptNumber"`
	}
	must(db.Collection("subscriptionpayments").FindOne(ctx, bson.M{"hostelId": main, "status": "SETTLED"}).Decode(&paid))
	for tok, want := range map[string]int{asOwner: 3, asPartner: 0} { // and the owner sees the three cancelled ones
		h := call("GET", "/hostel-admin/billing", tok, "", 200)["history"].(map[string]any)
		if len(h["invoices"].([]any)) != want*2 || len(h["payments"].([]any)) != want {
			t.Fatalf("bills %v, payments %v, want %d of each", h["invoices"], h["payments"], want)
		}
	}
	for _, path := range []string{"invoice/" + period["invoiceNumber"].(string), "receipt/" + paid.ReceiptNumber} {
		req := httptest.NewRequest("GET", "/api/v1/hostel-admin/billing/documents/"+path, nil)
		req.Header.Set("Authorization", "Bearer "+asPartner)
		w := httptest.NewRecorder()
		if router.ServeHTTP(w, req); w.Code != 404 {
			t.Fatalf("a partner opened %s: %d", path, w.Code)
		}
	}
	for kind, number := range map[string]string{"invoice": period["invoiceNumber"].(string), "receipt": paid.ReceiptNumber} {
		if hidden, err := svc.NativeDocument(ctx, kind, number, []string{main.Hex()}); err != nil || hidden == nil {
			t.Fatalf("%s %s is not known as Native Branding's: %v", kind, number, err)
		}
	}

	// Only the owner renews, for the length they pick; the partner admin cannot even see it.
	renew := "/hostel-admin/native-branding/bill"
	bill(renew, asPartner, `{"cycle":"monthly"}`, 403)
	bill(renew, asOwner, `{"cycle":"weekly"}`, 422)
	early := bill(renew, asOwner, `{"cycle":"annual"}`, 200)
	monthly := bill(renew, asOwner, `{"cycle":"monthly"}`, 200)
	if early["amount"] != 90_000.0 || monthly["amount"] != 10_000.0 || monthly["invoiceNumber"] == early["invoiceNumber"] {
		t.Fatalf("yearly %v, then monthly %v", early, monthly)
	}
	if n, _ := db.Collection("subscriptioninvoices").CountDocuments(ctx, bson.M{"kind": "NATIVE", "status": "OPEN"}); n != 1 {
		t.Fatalf("%d open bills", n)
	}
	call("PATCH", one, asSuper, `{"price":{"monthly":12000}}`, 200)
	dearer := bill(renew, asOwner, `{"cycle":"monthly"}`, 200)
	var held struct {
		ID bson.ObjectID `bson:"_id"`
	}
	must(db.Collection("subscriptioninvoices").FindOne(ctx, bson.M{"invoiceNumber": dearer["invoiceNumber"]}).Decode(&held))
	proof := insert("subscriptionpayments", bson.M{"invoiceId": held.ID, "status": "IN_REVIEW"})
	call("PATCH", one, asSuper, `{"price":{"monthly":10000}}`, 200)
	var still struct{ Status string }
	must(db.Collection("subscriptioninvoices").FindOne(ctx, bson.M{"_id": held.ID}).Decode(&still))
	if dearer["amount"] != 12_000.0 || still.Status != "OPEN" {
		t.Fatalf("a new price bills %v, and with proof sent the bill is %s", dearer["amount"], still.Status)
	}
	_, err = db.Collection("subscriptionpayments").DeleteOne(ctx, bson.M{"_id": proof})
	must(err)
	// The proof came to nothing: the morning job gives the bill the price agreed since.
	openBill := func() (inv struct {
		ID            bson.ObjectID `bson:"_id"`
		Amount        int64         `bson:"amount"`
		InvoiceNumber string        `bson:"invoiceNumber"`
	}) {
		t.Helper()
		must(db.Collection("subscriptioninvoices").FindOne(ctx, bson.M{"kind": "NATIVE", "status": "OPEN"}).Decode(&inv))
		return inv
	}
	_, err = svc.NativeRenewals(ctx, nil, now)
	must(err)
	if got := openBill(); got.Amount != 10_000 {
		t.Fatalf("after the morning job the bill asks %d", got.Amount)
	}
	// The payment partner does not answer: the price is saved, the answer says the bill is not
	// changed yet, and saving again changes it.
	_, err = db.Collection("subscriptioninvoices").UpdateOne(ctx, bson.M{"_id": openBill().ID}, bson.M{"$set": bson.M{"softmatoInvoiceNo": "SM-1"}})
	must(err)
	svc.Softmato = softmato.New("http://127.0.0.1:1", "x", "x")
	if got := call("PATCH", one, asSuper, `{"price":{"monthly":11000}}`, 503)["errorCode"]; got != "NATIVE_BILL_NOT_CHANGED" || row().Price.Monthly != 11_000 || openBill().Amount != 10_000 {
		t.Fatalf("%v: price %d, bill %d", got, row().Price.Monthly, openBill().Amount)
	}
	svc.Softmato = nil
	call("PATCH", one, asSuper, `{"price":{"monthly":11000}}`, 200)
	if got := openBill(); got.Amount != 11_000 {
		t.Fatalf("saved again, the bill asks %d", got.Amount)
	}
	// While it is off its bill cannot change; switching it on does that.
	call("POST", one+"/switch", asSuper, `{"on":false,"reason":"A pause"}`, 200)
	call("PATCH", one, asSuper, `{"price":{"monthly":10000}}`, 200)
	if got := openBill(); got.Amount != 11_000 {
		t.Fatalf("while off, the bill asks %d", got.Amount)
	}
	call("POST", one+"/switch", asSuper, `{"on":true}`, 200)
	if got := openBill(); got.Amount != 10_000 {
		t.Fatalf("switched on again, the bill asks %d", got.Amount)
	}
	if monthly = bill(renew, asOwner, `{"cycle":"monthly"}`, 200); monthly["amount"] != 10_000.0 {
		t.Fatalf("the price agreed now: %v", monthly)
	}
	number := monthly["invoiceNumber"].(string)
	pays := "/hostel-admin/billing/pay-instructions"
	if got := call("GET", pays, asOwner, "", 200)["instructions"].(map[string]any); got["invoice"] != nil {
		t.Fatalf("the plan's pay page offers %v", got["invoice"])
	}
	if got := call("GET", pays+"?invoiceNumber="+number, asOwner, "", 200)["instructions"].(map[string]any); got["amountDue"] != 10_000.0 || got["reference"] != number {
		t.Fatalf("pay %v", got)
	}
	call("GET", pays+"?invoiceNumber="+number, asPartner, "", 403)
	call("GET", pays+"?invoiceNumber="+first["invoiceNumber"].(string), asOwner, "", 409)
	planUntouched("renewal open")

	// §4's four ways to pay. Each pays one month.
	days := func(name string, wantStart, wantEnd time.Time) {
		t.Helper()
		if r := row(); !r.Period.Start.Equal(wantStart) || !r.Period.End.Equal(wantEnd) {
			t.Fatalf("%s: %v to %v, want %v to %v", name, r.Period.Start, r.Period.End, wantStart, wantEnd)
		}
	}
	month := func(start time.Time) time.Time { v, err := bs.MonthsEnd(start, 1); must(err); return v }
	oldEnd := *end
	pay(number, nil)
	next := oldEnd.Add(time.Millisecond)
	days("early", next, month(next))
	planUntouched("paid early")

	buy := func() string {
		t.Helper()
		return bill(renew, asOwner, `{"cycle":"monthly"}`, 200)["invoiceNumber"].(string)
	}
	oldEnd = *row().Period.End
	now = oldEnd.Add(50 * time.Hour) // the last day of grace
	pay(buy(), nil)
	next = oldEnd.Add(time.Millisecond)
	days("in grace", next, month(next))

	// Proof sent in grace and checked after it still follows the old end.
	oldEnd = *row().Period.End
	now = oldEnd.Add(50 * time.Hour)
	number, sent := buy(), now
	now = oldEnd.Add(100 * time.Hour)
	pay(number, &sent)
	next = oldEnd.Add(time.Millisecond)
	days("proof in grace, checked after", next, month(next))

	oldEnd = *row().Period.End
	now = oldEnd.AddDate(0, 0, 10)
	if s := new(nativebrand.Row); true {
		*s = row()
		if s.Status(now).State != nativebrand.Off {
			t.Fatalf("ten days late is %s", s.Status(now).State)
		}
	}
	pay(buy(), nil)
	days("after Off", now, month(now))
	if r := row(); !r.Status(now).State.Shows() {
		t.Fatal("paid after Off and still off")
	}

	oldEnd = *row().Period.End
	now = oldEnd.AddDate(0, 0, 60)
	if r := row(); r.Status(now).State != nativebrand.Ended {
		t.Fatalf("sixty days late is %s", r.Status(now).State)
	}
	pay(buy(), nil)
	days("after Ended", now, month(now))
	planUntouched("paid after Ended")

	// The morning job: raised seven days before, and each notice once, to the owner alone.
	n := &notifications.Service{DB: db}
	oldEnd = *row().Period.End
	told := func(day time.Time) (titles []string) {
		t.Helper()
		_, err := db.Collection("notifications").DeleteMany(ctx, bson.M{})
		must(err)
		for range 2 { // run twice, as a restart would
			_, err := svc.NativeRenewals(ctx, n, day)
			must(err)
		}
		cur, err := db.Collection("notifications").Find(ctx, bson.M{})
		must(err)
		var rows []struct {
			Title  string        `bson:"title"`
			UserID bson.ObjectID `bson:"userId"`
		}
		must(cur.All(ctx, &rows))
		for _, r := range rows {
			if r.UserID != owner {
				t.Fatalf("%q went to somebody else", r.Title)
			}
			titles = append(titles, r.Title)
		}
		return titles
	}
	noon := oldEnd.Add(-12 * time.Hour)
	for _, x := range []struct {
		days int
		want string
	}{{-8, ""}, {-7, "Native Branding ends in 7 days"}, {-6, ""}, {-4, ""}, {-3, "Native Branding ends in 3 days"}, {-2, ""}, {-1, "Native Branding ends tomorrow"}, {0, ""},
		{1, "Native Branding has ended"}, {2, "Native Branding has ended"}, {3, "Native Branding has ended"}, {4, ""}} {
		if got := strings.Join(told(noon.AddDate(0, 0, x.days)), "|"); got != x.want {
			t.Fatalf("%d days from the end: %q, want %q", x.days, got, x.want)
		}
	}
	if c, _ := db.Collection("subscriptioninvoices").CountDocuments(ctx, bson.M{"kind": "NATIVE", "status": "OPEN", "dueAt": oldEnd}); c != 1 {
		t.Fatalf("%d renewal bills were raised", c)
	}
	planUntouched("renewal unpaid")

	// Switched off by us: no bill, no notice, and nothing to pay.
	put(bson.M{"offAt": now, "offReason": "Agreement ended"})
	bill(renew, asOwner, `{"cycle":"annual"}`, 409)
	if got := told(noon.AddDate(0, 0, 2)); got != nil {
		t.Fatalf("switched off and told %v", got)
	}
}

func same(a, b *time.Time) bool { return (a == nil) == (b == nil) && (a == nil || a.Equal(*b)) }
