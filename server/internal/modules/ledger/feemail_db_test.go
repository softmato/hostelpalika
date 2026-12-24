package ledger

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
)

// One "please pay" email a week per resident, about everything they have to pay (owner,
// 2026-12-24). TS: dunning.test.ts.
func TestOneFeeMailAWeek(t *testing.T) {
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
	db := client.Database("hostelpalika_feemail_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()

	type sent struct {
		Subject, HTML string
		To            []string
	}
	var box []sent
	status := http.StatusOK
	mails := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		w.WriteHeader(status)
		if status == http.StatusOK {
			var page []sent
			if err := json.Unmarshal(raw, &page); err != nil {
				t.Errorf("not a page of mails: %v", err)
			}
			box = append(box, page...)
		}
		_, _ = w.Write([]byte(`{"data":[]}`))
	}))
	defer mails.Close()
	sender := email.NewSender("key", "hostelpalika.com", "", db)
	sender.URL = mails.URL
	e := &Engine{DB: db, Mail: sender, Config: platformconfig.New(db), AppURL: func(p string) string { return "https://x.test" + p }}

	put := func(coll string, doc bson.M) {
		t.Helper()
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(coll, err)
		}
	}
	hostel, asha, bina := bson.NewObjectID(), bson.NewObjectID(), bson.NewObjectID()
	put("hostels", bson.M{"_id": hostel, "name": "Sun Hostel"})
	put("residents", bson.M{"_id": asha, "hostelId": hostel, "isDeleted": false, "status": "ACTIVE", "firstName": "Asha", "lastName": "Rai", "email": "asha@x.test"})
	put("residents", bson.M{"_id": bina, "hostelId": hostel, "isDeleted": false, "status": "ACTIVE", "firstName": "Bina", "lastName": "Rai", "email": "bina@x.test"})
	start := time.Date(2026, 8, 1, 2, 0, 0, 0, time.UTC)
	bill := func(who bson.ObjectID, period any, total int64, dueIn int) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		put("invoices", bson.M{"_id": id, "hostelId": hostel, "residentId": who, "period": period, "status": "OPEN", "totalAmount": total, "dueDate": start.AddDate(0, 0, dueIn)})
		return id
	}
	// Asha: two months and a one-off, each on its own ladder. Part of one is paid.
	first := bill(asha, "2083-04", 8000, 7)
	bill(asha, nil, 500, 9)
	bill(asha, "2083-05", 9000, 12)
	put("invoicebalances", bson.M{"invoiceId": first, "settledAmount": 3000})
	// Hers, but far away, so not in the mail yet.
	bill(asha, "2083-08", 7777, 300)
	bill(bina, "2083-04", 6000, 7)

	last, counts := map[string]time.Time{}, map[string]int{}
	var biggest string
	for day := range 60 {
		now := start.AddDate(0, 0, day)
		box = nil
		if _, err := e.RunPaymentReminders(ctx, now); err != nil {
			t.Fatal(err)
		}
		if _, err := e.RunPaymentReminders(ctx, now); err != nil { // twice a day is once
			t.Fatal(err)
		}
		for _, m := range box {
			if m.Subject == "2 residents still not paid — Sun Hostel" {
				continue
			}
			who := m.To[0]
			if before, ok := last[who]; ok && bs.DaysBetween(before, now) < 7 {
				t.Errorf("%s got mails on %s and %s", who, before.Format("Jan 2"), now.Format("Jan 2"))
			}
			last[who] = now
			counts[who]++
			if who == "asha@x.test" && len(m.HTML) > len(biggest) {
				biggest = m.HTML
			}
			if strings.Contains(m.HTML, "7,777") {
				t.Error("a bill for later is in the mail")
			}
		}
	}
	if counts["asha@x.test"] < 5 || counts["bina@x.test"] < 5 {
		t.Errorf("too few reminders: %v", counts)
	}
	for _, want := range []string{"3 unpaid bills", "5,000", "500", "9,000", "14,500"} {
		if !strings.Contains(biggest, want) {
			t.Errorf("the mail does not say %q", want)
		}
	}

	// A mail that did not leave does not use up the week.
	cara := bson.NewObjectID()
	put("residents", bson.M{"_id": cara, "hostelId": hostel, "isDeleted": false, "status": "ACTIVE", "firstName": "Cara", "lastName": "Rai", "email": "cara@x.test"})
	later := start.AddDate(1, 0, 0)
	put("invoices", bson.M{"_id": bson.NewObjectID(), "hostelId": hostel, "residentId": cara, "period": "2084-04", "status": "OPEN", "totalAmount": 100, "dueDate": later})
	status = http.StatusUnprocessableEntity
	if _, err := e.RunPaymentReminders(ctx, later); err != nil {
		t.Fatal(err)
	}
	if n, _ := db.Collection("residents").CountDocuments(ctx, bson.M{"_id": cara, "feeMailedAt": bson.M{"$exists": true}}); n != 0 {
		t.Error("a mail that did not leave was written down as sent")
	}
}
