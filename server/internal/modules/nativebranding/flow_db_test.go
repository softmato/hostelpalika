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
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

// The whole way of a client, as the owner and superadmin walk it: asked, accepted, half paid,
// tested, paused, paid, live by itself, and the first period paid inside its 7 days.
func TestFlowFromRequestToLive(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativeflowtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		doc["_id"] = id
		_, err := db.Collection(coll).InsertOne(ctx, doc)
		must(err)
		return id
	}
	super := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE"})
	owner := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE", "name": "Sita Owner", "phone": "9800000000"})
	main := insert("hostels", bson.M{"name": "Wow Residency", "slug": "wow-residency", "ownerId": owner, "status": "PUBLISHED", "isDeleted": false})
	insert("hostelmembers", bson.M{"hostelId": main, "userId": owner, "role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	sub := insert("hostelsubscriptions", bson.M{"hostelId": main, "status": "ACTIVE", "source": "PUBLIC", "planId": "go", "planName": "Go", "cycle": "annual", "cycleMonths": 12, "cycleTotal": 9000, "currentPeriodEnd": time.Now().AddDate(0, 5, 0)})
	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role, hostelIDs ...string) string {
		s, err := tokens.SignAccess(auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex(), HostelIDs: hostelIDs})
		must(err)
		return s
	}
	asSuper, asOwner := token(super, authz.Superadmin), token(owner, authz.HostelAdmin, main.Hex())

	now := time.Now().UTC().Truncate(time.Millisecond)
	log, site, bells := audit.New(db), platformconfig.New(db), &notifications.Service{DB: db}
	svc := &billing.Service{DB: db, Config: site, Audit: log, SiteURL: "https://hostelpalika.test"}
	settler := &billing.Settler{Service: svc, Now: func() time.Time { return now }}
	guards := authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)
	h := &Handler{DB: db, Guards: guards, Audit: log, Billing: svc, Notify: bells, SiteURL: "https://hostelpalika.test", Now: func() time.Time { return now }}
	svc.NativeNews = h.News
	router := gin.New()
	router.ContextWithFallback = true
	v1 := router.Group("/api/v1")
	h.Register(v1)
	(&billing.Admin{Service: svc, Guards: guards, Audit: log}).Register(v1)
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
	const mine, desk = "/hostel-admin/native-branding", "/platform/native-brands"
	one := desk + "/" + main.Hex()
	brand := func() map[string]any {
		t.Helper()
		return call("GET", mine, asOwner, "", 200)["brand"].(map[string]any)
	}
	put := func(set bson.M) {
		t.Helper()
		_, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": main}, bson.M{"$set": set})
		must(err)
		nativebrand.For(db).Forget()
	}
	// told is who heard what since the last time it was asked.
	told := func(want ...string) {
		t.Helper()
		var rows []struct {
			Title  string        `bson:"title"`
			UserID bson.ObjectID `bson:"userId"`
		}
		cur, err := db.Collection("notifications").Find(ctx, bson.M{}, options.Find().SetSort(bson.M{"_id": 1}))
		must(err)
		must(cur.All(ctx, &rows))
		_, err = db.Collection("notifications").DeleteMany(ctx, bson.M{})
		must(err)
		got := []string{}
		for _, r := range rows {
			who := "owner: "
			if r.UserID == super {
				who = "us: "
			}
			got = append(got, who+r.Title)
		}
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Fatalf("told %q, want %q", got, want)
		}
	}
	// payOpen settles the one bill that waits, as the checkout does.
	payOpen := func(want float64) {
		t.Helper()
		bills := brand()["bills"].([]any)
		if len(bills) != 1 || bills[0].(map[string]any)["amountDue"] != want {
			t.Fatalf("to pay %v, want one bill of %v", bills, want)
		}
		number := bills[0].(map[string]any)["invoiceNumber"].(string)
		call("GET", "/hostel-admin/billing/pay-instructions?invoiceNumber="+number, asOwner, "", 200)
		var inv struct {
			ID bson.ObjectID `bson:"_id"`
		}
		must(db.Collection("subscriptioninvoices").FindOne(ctx, bson.M{"invoiceNumber": number}).Decode(&inv))
		_, err := settler.SettlePayment(ctx, insert("subscriptionpayments", bson.M{"amount": want, "hostelId": main, "invoiceId": inv.ID, "subscriptionId": sub, "status": "PENDING", "method": "SOFTMATO"}), billing.SettleOptions{})
		must(err)
	}
	morning := func() {
		t.Helper()
		for range 2 { // run twice, as a restart would
			_, err := svc.NativeRenewals(ctx, bells, now)
			must(err)
		}
	}

	// The owner chooses everything, also the app id and the address.
	free := func(name string) any { return call("GET", "/public/native-names/"+name, "", "", 200)["free"] }
	if free("wowhome") != true || free("hostelpalika") != false || free("9x") != false || free("wow-home?address=1") != true || free("api?address=1") != false {
		t.Fatal("which app ids can be had")
	}
	want := `{"address":"own","appId":"wowhome","host":"portal.wow.test","color":"#8a1c3b","cycle":"halfYearly","name":"Wow Home","parts":[]}`
	call("POST", mine+"/request", asOwner, strings.Replace(want, "portal.wow.test", "wow", 1), 422)
	call("POST", mine+"/request", asOwner, strings.Replace(want, "wowhome", "hostelpalika", 1), 422)
	call("POST", mine+"/request", asOwner, want, 201)
	told("owner: We got your Native Branding package", "us: Wow Residency wants Native Branding")
	if p := call("GET", desk, asSuper, "", 200)["requests"].([]any)[0].(map[string]any)["package"].(map[string]any); p["appId"] != "wowhome" || p["host"] != "portal.wow.test" {
		t.Fatalf("the request: %v", p)
	}

	// One press accepts it: the first half is billed, and waits for the signature.
	call("POST", desk, asSuper, `{"hostelId":"`+main.Hex()+`","slug":"wowhome","parts":[]}`, 200)
	told("owner: Your Native Branding is accepted")
	if free("wowhome") != false {
		t.Fatal("an app id in use is still free")
	}
	number := brand()["bills"].([]any)[0].(map[string]any)["invoiceNumber"].(string)
	if got := call("GET", "/hostel-admin/billing/pay-instructions?invoiceNumber="+number, asOwner, "", 409)["errorCode"]; got != "SIGN_FIRST" {
		t.Fatalf("paid before signing: %v", got)
	}
	put(bson.M{"agreement.signedAt": now})
	payOpen(5_000)
	told("owner: We started your Native Branding", "us: Wow Residency paid. Start the work")

	call("POST", one+"/updates", asSuper, `{"message":""}`, 422)
	call("POST", one+"/updates", asSuper, `{"message":"Your address works."}`, 200)
	call("POST", one+"/updates", asSuper, `{"message":"Your logo is in."}`, 200)
	told("owner: News about your Native Branding", "owner: News about your Native Branding")
	if b := brand(); b["updates"].([]any)[0].(map[string]any)["text"] != "Your logo is in." || b["setupPaid"] != 5_000.0 || len(b["payments"].([]any)) != 1 {
		t.Fatalf("the progress: %v", b)
	}

	// Ready: three days to try it. A problem stops them, and ready again starts them again.
	put(bson.M{"web.host": "portal.wow.test", "web.status": "ACTIVE"})
	call("POST", mine+"/problem", asOwner, `{"message":"Too early"}`, 409)
	call("POST", one+"/preview", asSuper, `{"on":true}`, 200)
	told("owner: Your Native Branding is ready to test")
	call("POST", mine+"/problem", asOwner, `{"message":"The logo is cut off."}`, 200)
	told("us: Wow Residency found a problem")
	now = now.AddDate(0, 0, 5)
	morning()
	told()
	if b := brand(); b["testEnds"] != nil || b["testOver"] != false || b["problem"].(map[string]any)["text"] != "The logo is cut off." {
		t.Fatalf("after a problem: %v", b)
	}
	call("POST", one+"/preview", asSuper, `{"on":true}`, 200)
	told("owner: Your Native Branding is ready to test")
	seen := func() bool {
		var r nativebrand.Row
		must(db.Collection(nativebrand.Collection).FindOne(ctx, bson.M{"hostelId": main}).Decode(&r))
		return r.ShowsTo(owner, now)
	}
	now = now.AddDate(0, 0, 3)
	if !seen() || brand()["testOver"] != false {
		t.Fatal("the last day to test is a whole day")
	}

	// The days are over and nobody said yes: paused, and the rest is billed once.
	now = now.AddDate(0, 0, 1)
	morning()
	told("owner: Your Native Branding is paused")
	if b := brand(); seen() || b["testOver"] != true || b["problem"] != nil {
		t.Fatalf("after the days to test: %v", b)
	}
	// Paying the rest is a yes, and then it waits for us: nothing more is billed before we put it live.
	everybody := `{"on":true,"all":true}`
	call("POST", one+"/preview", asSuper, everybody, 409)
	payOpen(5_000)
	told("owner: Your setup is paid", "us: Wow Residency is ready to go live")
	morning()
	told()
	stranger := func() (sees bool, state any) {
		got := call("GET", "/public/brand?host=portal.wow.test", "", "", 200)
		return got["brand"] != nil, got["state"]
	}
	if sees, state := stranger(); sees || state != "PREVIEW" || brand()["state"] != "PREVIEW" || len(brand()["bills"].([]any)) != 0 {
		t.Fatalf("paid, and not live yet: %v %v", sees, brand())
	}
	// We can open the portal to everybody until then, and take it back. It costs them nothing.
	call("POST", one+"/preview", asSuper, everybody, 200)
	call("POST", one+"/preview", asSuper, everybody, 200)
	told("owner: Your portal is open")
	now = now.AddDate(0, 2, 0)
	morning()
	told()
	if sees, state := stranger(); !sees || state != "LIVE" || brand()["state"] != "OPEN" || len(brand()["bills"].([]any)) != 0 {
		t.Fatalf("open to everybody: %v %v %v", sees, state, brand())
	}
	call("POST", one+"/preview", asSuper, `{"on":false,"all":true}`, 200)
	if sees, _ := stranger(); sees || brand()["approved"] != true {
		t.Fatalf("closed again: %v %v", sees, brand())
	}
	call("POST", one+"/preview", asSuper, everybody, 200)
	told("owner: Your portal is open")
	// With an app in the package, no period starts before it is on Google Play.
	put(bson.M{"parts": bson.A{"android"}})
	if got := call("POST", one+"/go-live", asSuper, `{}`, 409)["errorCode"]; got != "NATIVE_APP_NOT_OUT" {
		t.Fatalf("billed for an app they do not have: %v", got)
	}
	put(bson.M{"parts": bson.A{}})
	call("POST", one+"/go-live", asSuper, `{}`, 200)
	told("owner: Your Native Branding is live", "us: Wow Residency is live")
	b := brand()
	if bill := b["bills"].([]any)[0].(map[string]any); b["state"] != "LIVE" || b["approved"] != true || b["cycle"] != "halfYearly" || bill["kind"] != "NATIVE" || bill["dueAt"] != b["payBy"] || len(b["payments"].([]any)) != 2 {
		t.Fatalf("live: %v", b)
	}
	// The first period: reminded inside its 7 days, and off after them.
	for _, x := range []struct {
		days  int
		title string
	}{{1, ""}, {4, "owner: Native Branding ends in 3 days"}, {5, ""}, {6, "owner: Native Branding ends tomorrow"}, {8, ""}} {
		start := now
		now = now.AddDate(0, 0, x.days)
		morning()
		if x.title == "" {
			told()
		} else {
			told(x.title)
		}
		if state := brand()["state"]; (state == "LIVE") != (x.days <= 7) {
			t.Fatalf("%d days after going live it is %v", x.days, state)
		}
		now = start
	}
	now = now.AddDate(0, 0, 7)
	payOpen(22_000)
	if b := brand(); b["payBy"] != nil || b["state"] != "LIVE" || len(b["bills"].([]any)) != 0 || len(b["payments"].([]any)) != 3 {
		t.Fatalf("the first period paid: %v", b)
	}

	// Later they want their own mail and another colour. Not by themselves, and not before a yes to our price.
	call("PATCH", mine, asOwner, `{"color":"#1f3a7a"}`, 409)
	call("PATCH", mine, asOwner, `{"supportPhone":"9811111111"}`, 200)
	call("POST", one+"/accept", asSuper, `{}`, 409)
	change := `{"address":"own","color":"#1f3a7a","cycle":"halfYearly","name":"Wow Home","parts":["mail"]}`
	call("POST", mine+"/request", asOwner, change, 201)
	told("owner: We got your Native Branding change", "us: Wow Residency wants to change its Native Branding")
	if q := call("GET", one, asSuper, "", 200)["brand"].(map[string]any)["quote"].(map[string]any); q["once"] != 5_000.0 || q["price"].(map[string]any)["halfYearly"] != 27_500.0 {
		t.Fatalf("what our list says: %v", q)
	}
	priced := func(body string) (at string) {
		t.Helper()
		call("POST", one+"/accept", asSuper, body, 200)
		told("owner: The price of your Native Branding change")
		b := brand()
		if b["look"].(map[string]any)["color"] != "#8a1c3b" || len(b["parts"].([]any)) != 0 || len(b["bills"].([]any)) != 0 {
			t.Fatalf("changed before they said yes: %v", b)
		}
		return b["change"].(map[string]any)["at"].(string)
	}
	say := func(yes, at string, want int) {
		t.Helper()
		call("POST", mine+"/change", asOwner, `{"yes":`+yes+`,"at":"`+at+`"}`, want)
	}
	say("false", priced(`{"once":9000}`), 200)
	told("us: Wow Residency said no to the change")
	if got := call("GET", mine, asOwner, "", 200); got["request"] != nil || got["brand"].(map[string]any)["change"] != nil {
		t.Fatalf("after a no: %v", got)
	}
	call("POST", mine+"/request", asOwner, change, 201)
	told("owner: We got your Native Branding change", "us: Wow Residency wants to change its Native Branding")
	old := priced(`{"once":7000}`)
	now = now.Add(time.Minute)
	at := priced(`{"once":6000,"price":{"halfYearly":25000}}`) // they asked for less
	say("true", old, 409)
	say("true", at, 200)
	say("true", at, 409)
	told("us: Wow Residency said yes to the change")
	if b := brand(); b["agreement"] != nil || b["look"].(map[string]any)["color"] != "#8a1c3b" || b["change"].(map[string]any)["agreed"] != true || len(b["parts"].([]any)) != 1 {
		t.Fatalf("agreed, not signed and not paid: %v", b)
	}
	put(bson.M{"agreement.signedAt": now})
	payOpen(6_000)
	told("owner: We started on your change", "us: Wow Residency paid for the change")
	b = brand()
	if b["change"] != nil || b["look"].(map[string]any)["color"] != "#1f3a7a" || b["look"].(map[string]any)["supportPhone"] != "9811111111" {
		t.Fatalf("the change is paid: %v", b)
	}
	for _, x := range b["work"].([]any) {
		if w := x.(map[string]any); (w["key"] == "mail") == (w["done"] == true) && w["key"] != "look" {
			t.Fatalf("what is left of our work: %v", b["work"])
		}
	}
	// A colour we do not charge for: on at once, and nothing to sign again.
	call("POST", mine+"/request", asOwner, strings.Replace(change, "#1f3a7a", "#5b2a86", 1), 201)
	call("POST", one+"/accept", asSuper, `{}`, 200)
	now = now.Add(time.Minute)
	say("true", brand()["change"].(map[string]any)["at"].(string), 200)
	if b := brand(); b["change"] != nil || b["agreement"] == nil || b["look"].(map[string]any)["color"] != "#5b2a86" || len(b["bills"].([]any)) != 0 {
		t.Fatalf("a free change: %v", b)
	}
	told("owner: We got your Native Branding change", "us: Wow Residency wants to change its Native Branding", "owner: The price of your Native Branding change", "us: Wow Residency said yes to the change")

	// Paid while the standby took the payments, so nobody here saw it: the morning job puts it on.
	put(bson.M{"offer": bson.M{"agreedAt": now, "at": now, "once": 0, "package": bson.M{"color": "#225577", "name": "Wow Residency"}}})
	morning()
	told("owner: We started on your change", "us: Wow Residency paid for the change")
	if b := brand(); b["change"] != nil || b["look"].(map[string]any)["color"] != "#225577" {
		t.Fatalf("a change the morning job caught up: %v", b)
	}

	// The day we ship something new, they hear of it once, and do not have it until they buy it.
	was := plans.NativeParts
	plans.NativeParts, plans.NativePartNames["sms"] = append(slices.Clone(was), "sms"), "SMS in your name"
	defer func() { plans.NativeParts = was; delete(plans.NativePartNames, "sms") }()
	morning()
	told("owner: New for Native Branding: SMS in your name")
	if parts := brand()["parts"].([]any); len(parts) != 1 {
		t.Fatalf("a new part is not theirs yet: %v", parts)
	}
}
