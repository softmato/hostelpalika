package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"golang.org/x/crypto/bcrypt"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

// showcase: the made-up hostel behind the pictures on /native-branding, written fresh into its
// own database on this computer. apps/web/scripts/native-shots.mjs opens our real portal and app
// on it. Every person, phone and amount is invented.
//
//	go run ./cmd/dev showcase
const (
	showcaseDB = "hostelpalika_showcase"
	// showcasePassword opens every login of that local hostel.
	showcasePassword = "Showcase-pass-1"
	// showcaseKey is the PERSONAL_DATA_ENCRYPTION_KEY the local API is started with.
	showcaseKey = "0000000000000000000000000000000000000000000000000000000000000001"
)

func init() {
	if len(os.Args) < 2 || os.Args[1] != "showcase" {
		return
	}
	if err := showcase(context.Background()); err != nil {
		fmt.Fprintln(os.Stderr, "dev showcase:", err)
		os.Exit(1)
	}
	os.Exit(0)
}

func showcase(ctx context.Context) error {
	mc, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/"+showcaseDB+"?directConnection=true")
	if err != nil {
		return err
	}
	defer func() { _ = mc.Disconnect(ctx) }()
	if err := db.Drop(ctx); err != nil {
		return err
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	ago := func(d int) time.Time { return now.AddDate(0, 0, -d) }
	pass, err := bcrypt.GenerateFromPassword([]byte(showcasePassword), 4)
	if err != nil {
		return err
	}
	var failed error
	put := func(coll string, doc bson.D) bson.ObjectID {
		id := bson.NewObjectID()
		doc = append(bson.D{{Key: "_id", Value: id}}, doc...)
		have := bson.M{}
		for _, e := range doc {
			have[e.Key] = true
		}
		for _, e := range (bson.D{{Key: "isDeleted", Value: false}, {Key: "createdAt", Value: ago(120)}, {Key: "updatedAt", Value: ago(1)}, {Key: "__v", Value: 0}}) {
			if have[e.Key] == nil {
				doc = append(doc, e)
			}
		}
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil && failed == nil {
			failed = fmt.Errorf("%s: %w", coll, err)
		}
		return id
	}
	hostel := bson.NewObjectID()
	user := func(name, email, role string) bson.ObjectID {
		return put("users", bson.D{{Key: "name", Value: name}, {Key: "email", Value: email}, {Key: "image", Value: nil}, {Key: "emailVerified", Value: true}, {Key: "emailVerifiedAt", Value: ago(120)},
			{Key: "passwordHash", Value: string(pass)}, {Key: "authProvider", Value: "LOCAL"}, {Key: "role", Value: role}, {Key: "mustChangePassword", Value: false}, {Key: "lockPinSetAt", Value: nil},
			{Key: "lockPinFailures", Value: 0}, {Key: "tokenVersion", Value: 0}, {Key: "hostelIds", Value: bson.A{hostel}}, {Key: "status", Value: "ACTIVE"}, {Key: "isDemoData", Value: false}})
	}
	owner := user("Anita Karki", "owner@showcase.test", "HOSTEL_ADMIN")
	warden := user("Ramesh Lama", "warden@showcase.test", "WARDEN")
	resident := user("Prabin Gurung", "resident@showcase.test", "RESIDENT")
	user("Sita Rai", "platform@showcase.test", "SUPERADMIN") // for the superadmin's pages
	for _, m := range []struct {
		user bson.ObjectID
		role string
	}{{owner, "HOSTEL_ADMIN"}, {warden, "WARDEN"}, {resident, "RESIDENT"}} {
		may := bson.A{}
		if m.role == "WARDEN" { // what a new warden may do
			may = bson.A{"registerResidents", "viewPayments", "approvePayments", "recordCash", "manageFood", "manageNotices", "viewComplaints", "updateComplaints", "viewNightStatus", "updateNightStatus", "manageMaintenance", "recordExpenses", "manageStock"}
		}
		put("hostelmembers", bson.D{{Key: "hostelId", Value: hostel}, {Key: "userId", Value: m.user}, {Key: "role", Value: m.role}, {Key: "status", Value: "ACTIVE"}, {Key: "permissions", Value: may}})
	}

	rooms := []struct {
		number, kind string
		beds, floor  int
	}{{"001", "Single Room", 1, 0}, {"002", "Double Sharing", 2, 0}, {"003", "Double Sharing", 2, 0}, {"004", "Triple Sharing", 3, 0},
		{"101", "Single Room", 1, 1}, {"102", "Double Sharing", 2, 1}, {"103", "Double Sharing", 2, 1}, {"104", "Triple Sharing", 3, 1}}
	ids := map[string]bson.ObjectID{}
	for _, r := range rooms {
		ids[r.number] = put("hostelrooms", bson.D{{Key: "hostelId", Value: hostel}, {Key: "floor", Value: r.floor}, {Key: "number", Value: r.number}, {Key: "roomType", Value: r.kind}, {Key: "beds", Value: r.beds}, {Key: "createdBy", Value: owner}})
	}
	kinds := []struct {
		name, bed   string
		rooms, beds int
		rent        int
	}{{"Single Room", "SINGLE", 2, 1, 14000}, {"Double Sharing", "DOUBLE_SHARING", 4, 2, 10500}, {"Triple Sharing", "TRIPLE_SHARING", 2, 3, 8500}}
	shape, rates := bson.A{}, bson.A{}
	for _, k := range kinds {
		shape = append(shape, bson.D{{Key: "roomType", Value: k.name}, {Key: "rooms", Value: k.rooms}, {Key: "bedsPerRoom", Value: k.beds}, {Key: "vacantBeds", Value: 0}})
		rates = append(rates, bson.D{{Key: "roomType", Value: k.name}, {Key: "bedType", Value: k.bed}, {Key: "monthlyAmount", Value: k.rent}, {Key: "currency", Value: "NPR"}})
	}
	if _, err := db.Collection("hostels").InsertOne(ctx, bson.D{{Key: "_id", Value: hostel}, {Key: "name", Value: showcaseName}, {Key: "slug", Value: "showcase"}, {Key: "referencePrefix", Value: "HMR"}, {Key: "ownerId", Value: owner}, {Key: "parentHostelId", Value: nil},
		{Key: "status", Value: "PUBLISHED"}, {Key: "verificationStatus", Value: "VERIFIED"}, {Key: "hostelType", Value: "BOYS"}, {Key: "gender", Value: "BOYS"}, {Key: "totalFloors", Value: 2},
		{Key: "location", Value: bson.D{{Key: "area", Value: "Baneshwor"}, {Key: "city", Value: "Kathmandu"}, {Key: "address", Value: "Baneshwor, Kathmandu"}}},
		{Key: "contact", Value: bson.D{{Key: "phone", Value: "9800000010"}, {Key: "email", Value: "help@showcase.test"}}},
		{Key: "photos", Value: bson.A{bson.D{{Key: "url", Value: "/showcase-photo.svg"}, {Key: "kind", Value: "EXTERIOR"}}, bson.D{{Key: "url", Value: "/showcase-photo.svg"}, {Key: "kind", Value: "INTERIOR"}}}},
		{Key: "roomConfigurations", Value: shape}, {Key: "publicViewCount", Value: 412}, {Key: "kyc", Value: bson.D{{Key: "required", Value: true}, {Key: "status", Value: "APPROVED"}, {Key: "reviewedAt", Value: ago(110)}}},
		{Key: "isDeleted", Value: false}, {Key: "createdAt", Value: ago(120)}, {Key: "updatedAt", Value: ago(1)}, {Key: "__v", Value: 0}}); err != nil {
		return err
	}
	put("feeschedules", bson.D{{Key: "hostelId", Value: hostel}, {Key: "effectiveFrom", Value: ago(400)}, {Key: "effectiveTo", Value: nil}, {Key: "rates", Value: rates}, {Key: "fees", Value: bson.A{}}})
	put("hostelsubscriptions", bson.D{{Key: "hostelId", Value: hostel}, {Key: "status", Value: "ACTIVE"}, {Key: "planId", Value: "pro"}, {Key: "planName", Value: "Pro"}, {Key: "cycle", Value: "annual"}, {Key: "cycleMonths", Value: 12},
		{Key: "source", Value: "PUBLIC"}, {Key: "currentPeriodEnd", Value: now.AddDate(0, 8, 0)}, {Key: "dueBy", Value: nil}})
	put("hostelpaymentprofiles", bson.D{{Key: "hostelId", Value: hostel}, {Key: "displayName", Value: showcaseName}, {Key: "esewaId", Value: "9800000010"}, {Key: "gateways", Value: bson.A{}}})
	put("hostelsettings", bson.D{{Key: "hostelId", Value: hostel}, {Key: "openingBalance", Value: bson.D{{Key: "amount", Value: 85000}, {Key: "asOf", Value: ago(115)}}}, {Key: "khataItems", Value: bson.A{
		bson.D{{Key: "_id", Value: bson.NewObjectID()}, {Key: "name", Value: "Noodles"}, {Key: "price", Value: 40}, {Key: "active", Value: true}},
		bson.D{{Key: "_id", Value: bson.NewObjectID()}, {Key: "name", Value: "Laundry"}, {Key: "price", Value: 150}, {Key: "active", Value: true}},
		bson.D{{Key: "_id", Value: bson.NewObjectID()}, {Key: "name", Value: "Gas refill"}, {Key: "price", Value: 500}, {Key: "active", Value: true}}}}})
	// Their own portal, live at an address a browser on this computer opens without DNS.
	put("nativebrands", bson.D{{Key: "hostelId", Value: hostel}, {Key: "slug", Value: "showcase"}, {Key: "stage", Value: "LIVE"}, {Key: "price", Value: bson.D{{Key: "annual", Value: 100000}, {Key: "halfYearly", Value: 55000}, {Key: "monthly", Value: 10000}, {Key: "setup", Value: 35000}}},
		{Key: "period", Value: bson.D{{Key: "cycle", Value: "annual"}, {Key: "start", Value: ago(20)}, {Key: "end", Value: now.AddDate(0, 11, 0)}}}, {Key: "offAt", Value: nil}, {Key: "testers", Value: bson.A{}},
		{Key: "brand", Value: bson.D{{Key: "name", Value: showcaseName}, {Key: "shortName", Value: showcaseName}, {Key: "color", Value: "#7a1f2b"}, {Key: "logoUrl", Value: "http://showcase.localhost:3200/showcase-logo.svg"}, {Key: "iconUrl", Value: "http://showcase.localhost:3200/showcase-logo.svg"}, {Key: "supportPhone", Value: "9800000010"}}},
		{Key: "web", Value: bson.D{{Key: "host", Value: "showcase.localhost"}, {Key: "status", Value: "ACTIVE"}}}})
	if failed != nil {
		return failed
	}
	d := &demo{db: db, hostel: hostel, owner: owner, name: showcaseName, prefix: "HMR"}
	if err := d.seedHistory(ctx); err != nil {
		return err
	}
	// One of the made-up residents has a login, so there is a resident's portal to open.
	if _, err := db.Collection("residents").UpdateOne(ctx, bson.D{{Key: "phone", Value: seedPhone(0)}}, bson.D{{Key: "$set", Value: bson.D{{Key: "userId", Value: resident}, {Key: "email", Value: "resident@showcase.test"}, {Key: "khata", Value: bson.D{{Key: "status", Value: "ACTIVE"}}}}}}); err != nil {
		return err
	}
	// Their ID card, without which a resident's portal stays shut.
	card, err := crypto.NewPersonal(showcaseKey)
	if err != nil {
		return err
	}
	blob, err := card.Encrypt([]byte(`{"fullName":"Prabin Gurung","primaryEmail":"resident@showcase.test","primaryPhone":"9800000020","gender":"MALE","occupation":"STUDENT","dateOfBirth":"2004-03-12"}`))
	if err != nil {
		return err
	}
	put("userresidentprofiles", bson.D{{Key: "userId", Value: resident}, {Key: "encryptedData", Value: blob}, {Key: "payloadVersion", Value: 1}, {Key: "completedAt", Value: ago(60)}, {Key: "photoAssetId", Value: nil}, {Key: "shareCount", Value: 0}, {Key: "sharingEnabled", Value: true}})
	if failed != nil {
		return failed
	}
	// The mail a resident gets when their rent is in, as it leaves with the hostel's look on it.
	mail := email.PaymentVerified(14000, "", showcaseName, "2083-09", "", "https://portal.example.com/resident/payments", "RCP-2083-0412", 0, "Prabin")
	if err := os.WriteFile(filepath.Join(os.TempDir(), "showcase-mail.html"), []byte(email.BrandEmail(mail.HTML, &email.Brand{LogoURL: "/showcase-logo.svg", Name: showcaseName})), 0o600); err != nil {
		return err
	}
	return d.showcaseDays(ctx, warden, resident)
}

// showcaseName is as wide as most hostels' names; the shots leave it out and the page writes
// the visitor's own there.
const showcaseName = "Himal Residency"

// showcaseDays is today: who is in tonight, what is for dinner, what is waiting for an answer.
func (d *demo) showcaseDays(ctx context.Context, warden, resident bson.ObjectID) error {
	now := time.Now().UTC().Truncate(time.Millisecond)
	cur, err := d.db.Collection("residents").Find(ctx, bson.D{{Key: "hostelId", Value: d.hostel}})
	if err != nil {
		return err
	}
	var people []struct {
		ID bson.ObjectID `bson:"_id"`
	}
	if err := cur.All(ctx, &people); err != nil {
		return err
	}
	docs := map[string][]any{}
	for _, n := range []struct {
		title, body, category string
		ago                   time.Duration
	}{
		{"Water off on Saturday, 10 AM to 1 PM", "The tank will be cleaned. Please fill a bucket before 10.", "NOTICE", 40 * time.Minute},
		{"Payment received", "Rs 14,000 for Poush 2083. Your receipt is ready.", "PAYMENT", 5 * time.Hour},
		{"Rent bill ready", "Your rent for Poush 2083 is Rs 14,000.", "PAYMENT", 27 * time.Hour},
		{"Complaint reply", "The hostel replied to “Tap in 001 is dripping”.", "COMPLAINT", 50 * time.Hour},
		{"Wi-Fi password changed", "The new password is on the board near the kitchen.", "NOTICE", 74 * time.Hour},
	} {
		docs["notifications"] = append(docs["notifications"], bson.D{{Key: "userId", Value: resident}, {Key: "hostelId", Value: d.hostel}, {Key: "title", Value: n.title}, {Key: "body", Value: n.body}, {Key: "category", Value: n.category},
			{Key: "kind", Value: "INFO"}, {Key: "actionState", Value: "PENDING"}, {Key: "channel", Value: "IN_APP"}, {Key: "data", Value: bson.D{}}, {Key: "priority", Value: "NORMAL"}, {Key: "status", Value: "SENT"},
			{Key: "createdAt", Value: now.Add(-n.ago)}, {Key: "updatedAt", Value: now.Add(-n.ago)}})
	}
	for i, p := range people {
		row := bson.D{{Key: "hostelId", Value: d.hostel}, {Key: "residentId", Value: p.ID}, {Key: "status", Value: "INSIDE_HOSTEL"}, {Key: "checkedAt", Value: now.Add(-time.Duration(i*3) * time.Minute)},
			{Key: "night", Value: bs.NightKey(now)}, {Key: "source", Value: "RESIDENT"}, {Key: "updatedBy", Value: d.owner}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}}
		if i == 4 || i == 9 {
			row[2].Value = "OUTSIDE_HOSTEL"
			row = append(row, bson.E{Key: "reasonCode", Value: "HOME"})
		}
		docs["nightstatuses"] = append(docs["nightstatuses"], row)
	}
	meals := bson.A{}
	for day, menu := range map[string][4]string{
		"SUNDAY": {"Milk tea, Puri tarkari", "Dal bhat, Cauli aloo, Achar", "Chana chiura", "Dal bhat, Chicken curry"}, "MONDAY": {"Milk tea, Roti, Aloo dum", "Dal bhat, Saag, Papad", "Samosa", "Dal bhat, Paneer curry"},
		"TUESDAY": {"Milk tea, Bread omelette", "Dal bhat, Beans aloo, Achar", "Chowmein", "Roti, Mixed vegetables, Kheer"}, "WEDNESDAY": {"Milk tea, Puri tarkari", "Dal bhat, Gundruk, Saag", "Pakoda", "Dal bhat, Egg curry"},
		"THURSDAY": {"Milk tea, Roti, Chana", "Dal bhat, Cauli aloo, Achar", "Chiura tarkari", "Dal bhat, Chicken curry"}, "FRIDAY": {"Milk tea, Bread jam", "Dal bhat, Soyabean, Saag", "Noodles", "Pulao, Aloo dum, Raita"},
		"SATURDAY": {"Milk tea, Sel roti", "Dal bhat, Chicken curry, Salad", "Momo", "Roti, Paneer, Kheer"}} {
		for i, kind := range []string{"BREAKFAST", "LUNCH", "SNACKS", "DINNER"} {
			meals = append(meals, bson.D{{Key: "dayOfWeek", Value: day}, {Key: "mealType", Value: kind}, {Key: "items", Value: strings.Split(menu[i], ", ")}})
		}
	}
	docs["foodroutines"] = []any{bson.D{{Key: "hostelId", Value: d.hostel}, {Key: "meals", Value: meals}, {Key: "updatedBy", Value: d.owner}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now},
		{Key: "timings", Value: bson.D{{Key: "BREAKFAST", Value: "7:00 AM - 8:00 AM"}, {Key: "LUNCH", Value: "9:30 AM - 10:30 AM"}, {Key: "SNACKS", Value: "4:00 PM - 5:00 PM"}, {Key: "DINNER", Value: "7:30 PM - 8:30 PM"}}}}}
	for i, n := range []struct{ title, body, kind string }{
		{"Wi-Fi password changed", "The new password is on the board near the kitchen.", "GENERAL"},
		{"Water off on Saturday, 10 AM to 1 PM", "The tank will be cleaned. Please fill a bucket before 10.", "MAINTENANCE"},
	} {
		when := now.Add(-time.Duration(26-i*22) * time.Hour)
		docs["notices"] = append(docs["notices"], bson.D{{Key: "hostelId", Value: d.hostel}, {Key: "title", Value: n.title}, {Key: "content", Value: n.body}, {Key: "category", Value: n.kind}, {Key: "isUrgent", Value: false}, {Key: "targetAudience", Value: "ALL"},
			{Key: "publishedAt", Value: when}, {Key: "expiresAt", Value: now.AddDate(0, 0, 9)}, {Key: "createdBy", Value: d.owner}, {Key: "updatedBy", Value: d.owner}, {Key: "createdAt", Value: when}, {Key: "updatedAt", Value: when}})
	}
	docs["complaints"] = []any{bson.D{{Key: "hostelId", Value: d.hostel}, {Key: "residentId", Value: people[3].ID}, {Key: "title", Value: "Bathroom tap is leaking"}, {Key: "description", Value: "The tap on the ground floor drips all night."},
		{Key: "category", Value: "MAINTENANCE"}, {Key: "isAnonymous", Value: false}, {Key: "status", Value: "PENDING"}, {Key: "slaDueAt", Value: now.Add(40 * time.Hour)}, {Key: "createdAt", Value: now.Add(-5 * time.Hour)}, {Key: "updatedAt", Value: now.Add(-5 * time.Hour)}}}
	docs["maintenancerequests"] = []any{bson.D{{Key: "hostelId", Value: d.hostel}, {Key: "title", Value: "Change the tube light in 103"}, {Key: "description", Value: "It blinks."}, {Key: "category", Value: "ELECTRIC"}, {Key: "priority", Value: "MEDIUM"},
		{Key: "status", Value: "OPEN"}, {Key: "isDeleted", Value: false}, {Key: "createdBy", Value: warden}, {Key: "createdAt", Value: now.Add(-8 * time.Hour)}, {Key: "updatedAt", Value: now.Add(-8 * time.Hour)}}}
	for coll, rows := range docs {
		if _, err := d.db.Collection(coll).InsertMany(ctx, rows); err != nil {
			return fmt.Errorf("%s: %w", coll, err)
		}
	}
	return nil
}
