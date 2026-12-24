package nativebranding

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

// An address on Resend's list gets no mail, its hostel hears of it once, and it works again when
// it leaves the list.
func TestDeadAddresses(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_deadmailtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)

	type row struct {
		ID     string `json:"id"`
		Email  string `json:"email"`
		Origin string `json:"origin"`
	}
	list := []row{{"1", "Asha@gamil.com", "bounce"}, {"2", "bina@old.test", "manual"}, {"3", "login@old.test", "bounce"}, {"4", "cross@x.test", "complaint"}}
	resend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/suppressions" || r.Header.Get("Authorization") != "Bearer full" {
			t.Errorf("asked %s", r.URL)
		}
		// Two on a page.
		from := 0
		for i, one := range list {
			if one.ID == r.URL.Query().Get("after") {
				from = i + 1
			}
		}
		page := list[from:min(from+2, len(list))]
		_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "has_more": from+2 < len(list), "data": page})
	}))
	defer resend.Close()
	var box [][]string
	mails := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var raw json.RawMessage
		_ = json.NewDecoder(r.Body).Decode(&raw)
		type sent struct{ To []string }
		page := []sent{}
		if json.Unmarshal(raw, &page) != nil {
			page = []sent{{}}
			_ = json.Unmarshal(raw, &page[0])
		}
		for _, m := range page {
			box = append(box, m.To)
		}
		_, _ = w.Write([]byte(`{"id":"1","data":[]}`))
	}))
	defer mails.Close()

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id := bson.NewObjectID()
		doc["_id"] = id
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return id
	}
	owner := insert("users", bson.M{"email": "owner@x.test", "role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	login := insert("users", bson.M{"email": "login@old.test", "role": "RESIDENT", "status": "ACTIVE"})
	sun, moon := insert("hostels", bson.M{"name": "Sun", "ownerId": owner}), insert("hostels", bson.M{"name": "Moon", "ownerId": owner})
	resident := func(hostel bson.ObjectID, first, addr, status string, user any) {
		insert("residents", bson.M{"hostelId": hostel, "isDeleted": false, "status": status, "firstName": first, "lastName": "Rai", "email": addr, "userId": user})
	}
	resident(sun, "Asha", "asha@gamil.com", "ACTIVE", nil)
	resident(sun, "Login", "", "ACTIVE", login)
	resident(moon, "Bina", "bina@old.test", "ACTIVE", nil)
	resident(moon, "Gone", "bina@old.test", "MOVED_OUT", nil)
	resident(moon, "Cross", "cross@x.test", "ACTIVE", nil)
	resident(moon, "Corrected", "good@x.test", "ACTIVE", login) // mail goes to their own address, and that works

	sender := email.NewSender("key", "hostelpalika.com", "", db)
	sender.URL = mails.URL
	h := &Handler{DB: db, Mail: sender, Notify: &notifications.Service{DB: db}, Resend: &Resend{Key: "full", URL: resend.URL, HTTP: http.DefaultClient}, Now: time.Now}
	bells := func() map[string]int {
		t.Helper()
		cur, err := db.Collection("notifications").Find(ctx, bson.M{})
		if err != nil {
			t.Fatal(err)
		}
		var rows []struct{ Title, Body string }
		if err := cur.All(ctx, &rows); err != nil {
			t.Fatal(err)
		}
		out := map[string]int{}
		for _, r := range rows {
			out[r.Title+": "+r.Body]++
		}
		return out
	}
	for range 2 { // the second hour says nothing new
		if err := h.watchDead(ctx); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"2 emails do not work: Asha Rai, Login Rai do not get our emails. Please correct their emails.", "An email does not work: Bina Rai does not get our emails. Please correct their email."}
	if got := bells(); len(got) != 2 || got[want[0]] != 1 || got[want[1]] != 1 {
		t.Fatalf("the hostels heard: %v", got)
	}

	m := func(cat email.Category, to ...string) email.Message {
		return email.Message{Category: cat, To: to, Subject: "S", HTML: "<p>x</p>"}
	}
	if r := sender.Send(ctx, m(email.Billing, " ASHA@gamil.com")); r.Sent || r.Reason != email.ReasonDead || len(box) != 0 {
		t.Fatalf("a mail to a dead address: %+v %v", r, box)
	}
	if r := sender.Send(ctx, m(email.Billing, "asha@gamil.com", "good@x.test")); !r.Sent || len(box) != 1 || len(box[0]) != 1 || box[0][0] != "good@x.test" {
		t.Fatalf("one of two is dead: %+v %v", r, box)
	}
	if r := sender.Send(ctx, m(email.Security, "asha@gamil.com")); !r.Sent {
		t.Fatalf("a code is always tried: %+v", r)
	}
	box = nil
	page := sender.SendBatch(ctx, []email.Message{m(email.Info, "good@x.test"), m(email.Info, "bina@old.test"), m(email.Info, "cross@x.test")})
	if len(page) != 3 || !page[0].Sent || page[1].Sent || page[1].Reason != email.ReasonDead || !page[2].Sent || len(box) != 2 {
		t.Fatalf("a page with a dead address: %+v %v", page, box)
	}

	list = list[1:] // Asha's works again
	if err := h.watchDead(ctx); err != nil {
		t.Fatal(err)
	}
	if r := sender.Send(ctx, m(email.Billing, "asha@gamil.com")); !r.Sent {
		t.Fatalf("off the list, and still not mailed: %+v", r)
	}
	if got := bells(); len(got) != 2 {
		t.Fatalf("told again: %v", got)
	}
}
