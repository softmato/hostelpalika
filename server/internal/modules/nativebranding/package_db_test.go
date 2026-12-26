package nativebranding

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Each kind of package, from its price to the day it goes live: what it must have first, what
// its setup bill asks, and what the public answer says it does not have.
func TestPackages(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativepackagetest?directConnection=true")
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
	super := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE"})
	owner := insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	asSuper, err := tokens.SignAccess(auth.TokenInput{UserID: super.Hex(), Role: string(authz.Superadmin), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex()})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	log := audit.New(db)
	guards := authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil)
	router := gin.New()
	router.ContextWithFallback = true
	(&Handler{DB: db, Guards: guards, Audit: log, Billing: &billing.Service{DB: db, Config: platformconfig.New(db), Audit: log}, Now: func() time.Time { return now }}).Register(router.Group("/api/v1"))
	call := func(method, path, body string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+asSuper)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s %s = %d %s, want %d", method, path, body, w.Code, w.Body, want)
		}
		var out map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if d, ok := out["data"].(map[string]any); ok {
			return d
		}
		return out
	}
	desk := "/platform/native-brands"
	put := func(hostel bson.ObjectID, change bson.M) {
		t.Helper()
		if _, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": hostel}, change); err != nil {
			t.Fatal(err)
		}
		nativebrand.For(db).Forget()
	}
	address := func(slug string) bson.M {
		return bson.M{"$set": bson.M{"agreement.signedAt": now, "brand.name": slug, "brand.color": "#8a1c3b", "web.host": "portal." + slug + ".test", "web.status": "ACTIVE"}}
	}

	for _, x := range []struct {
		slug, parts    string // parts as sent; "" sends none
		setup, monthly float64
		mail, webApp   bool
	}{
		{"portal", `[]`, 10_000, 4_000, false, false},
		{"webapp", `["webApp"]`, 15_000, 5_500, false, true},
		{"android", `["android"]`, 25_000, 7_500, false, false},
		{"mail", `["mail"]`, 15_000, 5_000, true, false},
		{"everything", `["mail","android","webApp"]`, 35_000, 10_000, true, true},
		{"unsaid", ``, 35_000, 10_000, true, true},
	} {
		hostel := insert("hostels", bson.M{"name": x.slug, "slug": x.slug, "ownerId": owner, "status": "PUBLISHED", "isDeleted": false})
		one := desk + "/" + hostel.Hex()
		body := `{"hostelId":"` + hostel.Hex() + `","slug":"` + x.slug + `"`
		if x.parts != "" {
			body += `,"parts":` + x.parts
		}
		made := call("POST", desk, body+"}", 200)["brand"].(map[string]any)
		if p := made["price"].(map[string]any); p["setup"] != x.setup || p["monthly"] != x.monthly {
			t.Fatalf("%s costs %v", x.slug, p)
		}
		put(hostel, address(x.slug))
		if x.mail {
			if got := call("POST", one+"/go-live", `{"free":"monthly"}`, 409)["errorCode"]; got != "MAIL_NOT_READY" {
				t.Fatalf("%s goes live without its mail: %v", x.slug, got)
			}
			put(hostel, bson.M{"$set": bson.M{"mail.domain": "mail." + x.slug + ".test", "mail.status": "ACTIVE"}})
			if got := call("PATCH", one, `{"parts":[]}`, 409)["errorCode"]; got != "MAIL_DOMAIN_CONNECTED" {
				t.Fatalf("%s drops mail while it is connected: %v", x.slug, got)
			}
		} else if got := call("PUT", one+"/mail", `{"domain":"mail.`+x.slug+`.test"}`, 409)["errorCode"]; got != "MAIL_NOT_IN_PACKAGE" {
			t.Fatalf("%s sets a mail domain it does not rent: %v", x.slug, got)
		}
		if bill := call("POST", one+"/bills", `{"kind":"setup"}`, 200)["bill"].(map[string]any); bill["amount"] != x.setup/2 {
			t.Fatalf("%s setup asks %v", x.slug, bill["amount"])
		}
		if live := call("POST", one+"/go-live", `{"free":"monthly"}`, 200)["brand"].(map[string]any); live["state"] != "LIVE" {
			t.Fatalf("%s is %v", x.slug, live["state"])
		}
		brand, _ := call("GET", "/public/brand?host=portal."+x.slug+".test", "", 200)["brand"].(map[string]any)
		if _, said := brand["webApp"]; said == x.webApp {
			t.Fatalf("%s: the public answer about the phone web app is %v", x.slug, brand)
		}
	}

	// A client from before packages has every part, and saying so is no new agreement.
	old := insert("hostels", bson.M{"name": "Old", "slug": "old", "ownerId": owner, "status": "PUBLISHED", "isDeleted": false})
	one := desk + "/" + old.Hex()
	call("POST", desk, `{"hostelId":"`+old.Hex()+`","slug":"old"}`, 200)
	put(old, address("old"))
	put(old, bson.M{"$set": bson.M{"price.monthly": 9_000}, "$unset": bson.M{"parts": 1}})
	if got := call("POST", one+"/go-live", `{"free":"monthly"}`, 409)["errorCode"]; got != "MAIL_NOT_READY" {
		t.Fatal("an old client goes live without its mail:", got)
	}
	signed := func() bool {
		b := call("GET", one, "", 200)["brand"].(map[string]any)
		if p := b["price"].(map[string]any); p["monthly"] != 9_000.0 {
			t.Fatal("its agreed price moved:", p)
		}
		return b["agreement"] != nil
	}
	call("PATCH", one, `{"parts":["webApp","android","mail"]}`, 200)
	if !signed() {
		t.Fatal("the same package asked for a new signature")
	}
	call("PATCH", one, `{"parts":["mail","webApp"]}`, 200)
	if signed() {
		t.Fatal("another package kept the old signature")
	}
	call("PATCH", one, `{"parts":["ios"]}`, 422)

	// Signed at the old price in the same moment as the price changes: that signature never stands.
	for range 20 {
		put(old, bson.M{"$set": bson.M{"price.monthly": 9_000}})
		stop, stopped := make(chan struct{}), make(chan error, 1)
		go func() {
			for {
				select {
				case <-stop:
					stopped <- nil
					return
				default:
					if _, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": old, "price.monthly": 9_000}, bson.M{"$set": bson.M{"agreement.signedAt": now}}); err != nil {
						stopped <- err
						return
					}
				}
			}
		}()
		got := call("PATCH", one, `{"price":{"monthly":9500}}`, 200)["brand"].(map[string]any)
		close(stop)
		if err := <-stopped; err != nil {
			t.Fatal(err)
		}
		if got["agreement"] != nil {
			t.Fatal("a signature for the old price stands beside the new one")
		}
	}

	// Parts added after half of the setup is paid: the rest asks for the difference, and going
	// live waits for it. The first period is billed on that day, for the length they chose.
	grown := insert("hostels", bson.M{"name": "Grown", "slug": "grown", "ownerId": owner, "status": "PUBLISHED", "isDeleted": false})
	one = desk + "/" + grown.Hex()
	call("POST", desk, `{"hostelId":"`+grown.Hex()+`","slug":"grown","address":"own","color":"#8a1c3b","cycle":"annual","name":"Grown","parts":[]}`, 200)
	put(grown, address("grown"))
	paid := func(want float64) {
		t.Helper()
		bill := call("POST", one+"/bills", `{"kind":"setup"}`, 200)["bill"].(map[string]any)
		if bill["amount"] != want {
			t.Fatalf("the setup asks %v, want %v", bill["amount"], want)
		}
		if _, err := db.Collection("subscriptioninvoices").UpdateOne(ctx, bson.M{"invoiceNumber": bill["invoiceNumber"]}, bson.M{"$set": bson.M{"status": "PAID"}}); err != nil {
			t.Fatal(err)
		}
	}
	refused := func(path, body, want string) {
		t.Helper()
		if got := call("POST", one+path, body, 409)["errorCode"]; got != want {
			t.Fatalf("%s %s: %v, want %s", path, body, got, want)
		}
	}
	paid(5_000)
	refused("/bills", `{"kind":"period","cycle":"annual"}`, "NATIVE_NOT_LIVE")
	call("PATCH", one, `{"parts":["webApp","android"],"price":{"annual":90000,"halfYearly":49500,"monthly":9000,"setup":25000}}`, 200)
	put(grown, bson.M{"$set": bson.M{"agreement.signedAt": now}})
	refused("/go-live", `{}`, "NATIVE_SETUP_UNPAID")
	paid(20_000)
	refused("/go-live", `{}`, "NATIVE_APP_NOT_OUT")
	call("PATCH", one, `{"android":{"storeUrl":"https://play.google.com/store/apps/details?id=com.softmato.grown"}}`, 200)
	call("POST", one+"/go-live", `{}`, 200)
	var first struct {
		Amount int64
		DueAt  time.Time `bson:"dueAt"`
		Cycle  string
	}
	if err := db.Collection("subscriptioninvoices").FindOne(ctx, bson.M{"hostelId": grown, "kind": "NATIVE", "status": "OPEN"}).Decode(&first); err != nil || first.Amount != 90_000 || first.Cycle != "annual" || !first.DueAt.After(now.AddDate(0, 0, 6)) {
		t.Fatalf("the first period's bill: %+v %v", first, err)
	}
}
