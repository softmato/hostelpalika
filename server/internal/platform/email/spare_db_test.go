package email

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// No mail is lost when Resend's day is full: Brevo takes it, or it waits and goes later. TS:
// email-sender.test.ts, "when Resend takes no more".
func TestResendTakesNoMore(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_sparemailtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)

	status, said, asked, got := 200, `{"id":"r1","data":[]}`, 0, []string{}
	keys, lost := []string{}, 0
	resend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		keys = append(keys, r.Header.Get("Idempotency-Key"))
		raw, _ := io.ReadAll(r.Body)
		if lost > 0 {
			lost--
			panic(http.ErrAbortHandler) // the mail came, and its answer never arrives
		}
		if bytes.Contains(raw, []byte("bad@")) {
			w.WriteHeader(http.StatusUnprocessableEntity)
			return
		}
		var one struct{ Subject string }
		_ = json.Unmarshal(raw, &one)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(said))
		if status == 200 {
			got = append(got, one.Subject)
		}
	}))
	defer resend.Close()
	full := func() {
		status, said, asked = 429, `{"statusCode":429,"name":"daily_quota_exceeded","message":"You have reached your daily email sending quota."}`, 0
	}

	type person struct{ Email, Name string }
	type sent struct {
		Sender, ReplyTo person
		To              []person
		Subject         string
		HTMLContent     string `json:"htmlContent"`
		Attachment      []struct{ Content, Name string }
	}
	credits, plan, box := 300, "free", []sent{}
	brevo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("api-key") != "brevo" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/account" {
			_ = json.NewEncoder(w).Encode(bson.M{"plan": bson.A{bson.M{"type": plan, "credits": credits, "creditsType": "sendLimit"}}})
			return
		}
		raw, _ := io.ReadAll(r.Body)
		var m sent
		if r.URL.Path != "/smtp/email" || json.Unmarshal(raw, &m) != nil {
			t.Errorf("Brevo got %s %s", r.URL.Path, raw)
		}
		box = append(box, m)
		credits--
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"messageId":"<b1>"}`))
	}))
	defer brevo.Close()

	s := NewSender("key", "hostelpalika.com", "", db)
	s.URL, s.BrevoURL, s.BrevoKey = resend.URL, brevo.URL, "brevo"
	left := func(n int) { credits, s.brevoAt = n, time.Time{} }
	waiting := func(want int64) {
		t.Helper()
		if n, err := db.Collection(heldMails).CountDocuments(ctx, bson.D{}); err != nil || n != want {
			t.Fatalf("%d mails wait, want %d (%v)", n, want, err)
		}
	}
	hostel := bson.NewObjectID().Hex()
	bill := Message{HostelID: hostel, Category: Billing, To: []string{"r@a.test"}, Subject: "Bill", HTML: "<p>x</p>", Attachments: []Attachment{{Content: []byte("pdf"), Filename: "a.pdf"}},
		Unsubscribe: &Unsubscribe{OneClickURL: "https://x.test/u", PageURL: "https://x.test/p"}}
	news := Message{Ours: true, To: []string{"n@a.test"}, Subject: "News", HTML: "<p>n</p>"}
	code := Message{Ours: true, Category: Security, To: []string{"c@a.test"}, Subject: "Code", HTML: "<p>1</p>"}

	if r := s.Send(ctx, bill); !r.Sent || r.ID != "r1" || len(box) != 0 {
		t.Fatalf("Resend takes it: %+v %+v", r, box)
	}

	// The day is full: Brevo takes it whole, and Resend is not asked again and again.
	full()
	if r := s.Send(ctx, bill); !r.Sent || r.Held || r.ID != "<b1>" || asked != 1 {
		t.Fatalf("through Brevo: %+v, Resend asked %d times", r, asked)
	}
	if m := box[0]; m.Sender != (person{"billing@hostelpalika.com", "HostelPalika Billing"}) || m.ReplyTo.Email != "info@hostelpalika.com" || m.To[0].Email != "r@a.test" || m.Subject != "Bill" ||
		!strings.Contains(m.HTMLContent, "https://x.test/p") || len(m.Attachment) != 1 || m.Attachment[0].Name != "a.pdf" || m.Attachment[0].Content != "cGRm" {
		t.Fatalf("Brevo got %+v", m)
	}

	// The last 50 are for codes. The rest waits, and a code never does.
	left(50)
	for _, m := range []Message{bill, news} {
		if r := s.Send(ctx, m); !r.Sent || !r.Held {
			t.Fatalf("%s should wait: %+v", m.Subject, r)
		}
	}
	if r := s.Send(ctx, code); !r.Sent || r.Held || box[len(box)-1].Subject != "Code" {
		t.Fatalf("a code goes: %+v", r)
	}
	left(0)
	if r := s.Send(ctx, code); r.Sent || r.Reason != "send_failed" {
		t.Fatalf("a code that cannot go says so: %+v", r)
	}
	waiting(2)

	// Still full: one try, nothing lost, and the job says so.
	asked = 0
	if n, err := s.Release(ctx); n != 0 || err == nil || !strings.HasPrefix(err.Error(), "2 mails wait") || asked != 1 {
		t.Fatalf("still full: %d went, asked %d times, %v", n, asked, err)
	}
	waiting(2)

	// A page of mail: one answer each, in order.
	left(51)
	at := len(box)
	page := s.SendBatch(ctx, []Message{news, news, code})
	if len(page) != 3 || page[0].Held || !page[1].Held || page[2].Held || !page[0].Sent || !page[1].Sent || !page[2].Sent || len(box) != at+2 {
		t.Fatalf("a page: %+v, Brevo got %d", page, len(box)-at)
	}
	waiting(3)

	// A paid Brevo plan has no day to keep a part of.
	plan = "subscription"
	left(0)
	if r := s.Send(ctx, news); !r.Sent || r.Held {
		t.Fatalf("a paid plan: %+v", r)
	}
	plan = "free"
	left(0)

	// A mail that is itself wrong goes nowhere and does not wait.
	status, said = 422, `{"statusCode":422,"name":"validation_error","message":"Invalid to field"}`
	if r := s.Send(ctx, bill); r.Sent || r.Reason != "send_failed" {
		t.Fatalf("a wrong mail: %+v", r)
	}
	waiting(3)

	// The next day: all of it goes, once.
	status, said, got = 200, `{"id":"r2"}`, nil
	if n, err := s.Release(ctx); n != 3 || err != nil || strings.Join(got, " ") != "Bill News News" {
		t.Fatalf("the next day: %d went (%v), %v", n, got, err)
	}
	waiting(0)

	// Without Brevo, and with Resend down, it still waits.
	s.BrevoKey, status, said = "", 500, "down"
	if r := s.Send(ctx, news); !r.Held {
		t.Fatalf("without Brevo: %+v", r)
	}
	waiting(1)

	// One bad address in a page stops nobody else's mail.
	status, said, got = 200, `{"id":"r3"}`, nil
	bad := news
	bad.To = []string{"bad@a.test"}
	if page := s.SendBatch(ctx, []Message{news, bad, news}); len(page) != 3 || !page[0].Sent || page[1].Sent || !page[2].Sent || strings.Join(got, " ") != "News News" {
		t.Fatalf("one bad address: %+v, went %v", page, got)
	}

	// The answer is lost: asked again with the same key, so it is one mail. The next has its own key.
	s.HTTP = &http.Client{Transport: &http.Transport{DisableKeepAlives: true}} // else Go may ask again itself
	keys, lost = nil, 1
	for range 2 {
		if r := s.Send(ctx, news); !r.Sent || r.Held || r.ID != "r3" {
			t.Fatalf("a lost answer: %+v", r)
		}
	}
	if len(keys) != 3 || keys[0] == "" || keys[0] != keys[1] || keys[1] == keys[2] {
		t.Fatalf("keys %q", keys)
	}

	// Only Resend takes a client's own domain, so its mail at the front says nothing about ours
	// behind it. Its second one is not tried.
	wow := bson.NewObjectID()
	if _, err := db.Collection(nativebrand.Collection).InsertOne(ctx, bson.M{"hostelId": wow, "stage": "LIVE", "period": bson.M{"end": time.Now().Add(24 * time.Hour)},
		"brand": bson.M{"name": "Wow Residency"}, "mail": bson.M{"domain": "mail.wow.test", "status": "ACTIVE"}}); err != nil {
		t.Fatal(err)
	}
	nativebrand.For(db).Forget()
	if _, err := db.Collection(heldMails).DeleteMany(ctx, bson.M{}); err != nil {
		t.Fatal(err)
	}
	full()
	s.BrevoKey = "brevo"
	left(0)
	theirs := bill
	theirs.HostelID = wow.Hex()
	for _, m := range []Message{theirs, theirs, news} {
		if r := s.Send(ctx, m); !r.Held {
			t.Fatalf("%s should wait: %+v", m.Subject, r)
		}
	}
	left(300)
	asked = 0
	if n, err := s.Release(ctx); n != 1 || err == nil || !strings.HasPrefix(err.Error(), "2 mails wait") || asked != 2 || box[len(box)-1].Subject != "News" {
		t.Fatalf("a client's mail in front: %d went, asked %d times, %v", n, asked, err)
	}
	waiting(2)
}
