package nativebranding

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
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
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// A client's mail domain from nothing to verified, broken, moved and taken away, against a
// stand-in for Resend that keeps a list as the real one does.
func TestMailDomain(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_nativemailtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)

	list, down, looks := map[string]string{"hostelpalika.com": "verified"}, false, 0
	var meanwhile func() // what happens while Resend thinks
	show := func(name string) map[string]any {
		return map[string]any{"id": "id-" + name, "name": name, "status": list[name], "records": []any{
			map[string]any{"record": "SPF", "name": "send", "type": "MX", "value": "feedback-smtp.amazonses.com", "priority": 10, "status": list[name]},
			map[string]any{"record": "DKIM", "name": "resend._domainkey", "type": "TXT", "value": "p=KEY", "status": list[name]},
		}}
	}
	resend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down || r.Header.Get("Authorization") != "Bearer full" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"statusCode":401,"name":"restricted_api_key","message":"This API key is restricted to only send emails"}`))
			return
		}
		if r.URL.Path == "/suppressions" { // the list of dead addresses, read by the same job
			_, _ = w.Write([]byte(`{"object":"list","has_more":false,"data":[]}`))
			return
		}
		path, ok := strings.CutPrefix(r.URL.Path, "/domains")
		if !ok {
			t.Errorf("Resend has no %s %s", r.Method, r.URL.Path)
		}
		name := strings.TrimSuffix(strings.TrimPrefix(path, "/id-"), "/verify")
		var out any
		switch {
		case r.Method == http.MethodGet && path == "":
			data := []any{}
			for n := range list {
				data = append(data, map[string]any{"id": "id-" + n, "name": n, "status": list[n]})
			}
			out = map[string]any{"object": "list", "data": data}
		case r.Method == http.MethodPost && path == "":
			var in struct{ Name string }
			_ = json.NewDecoder(r.Body).Decode(&in)
			list[in.Name] = "not_started"
			out = show(in.Name)
		case list[name] == "":
			w.WriteHeader(http.StatusNotFound)
			out = map[string]any{"message": "Domain not found"}
		case strings.HasSuffix(path, "/verify"):
			looks++
			out = map[string]any{"id": "id-" + name}
		case r.Method == http.MethodDelete:
			delete(list, name)
			out = map[string]any{"deleted": true}
		default:
			if out = show(name); meanwhile != nil {
				meanwhile()
			}
		}
		_ = json.NewEncoder(w).Encode(out)
	}))
	defer resend.Close()

	insert := func(coll string, doc bson.M) bson.ObjectID {
		t.Helper()
		id, given := doc["_id"].(bson.ObjectID)
		if !given {
			id = bson.NewObjectID()
			doc["_id"] = id
		}
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
		return id
	}
	wow, other := bson.NewObjectID(), bson.NewObjectID()
	for slug, id := range map[string]bson.ObjectID{"wow": wow, "other": other} {
		insert(nativebrand.Collection, bson.M{"hostelId": id, "slug": slug, "stage": "SETUP", "mail": bson.M{"domain": nil, "records": bson.A{}, "resendId": nil, "status": "PENDING"}})
	}
	super, owner := insert("users", bson.M{"role": "SUPERADMIN", "status": "ACTIVE"}), insert("users", bson.M{"role": "HOSTEL_ADMIN", "status": "ACTIVE"})
	tokens := auth.NewTokens("test-access-secret", "test-refresh-secret", time.Hour, time.Hour)
	token := func(user bson.ObjectID, role authz.Role) string {
		t.Helper()
		s, err := tokens.SignAccess(auth.TokenInput{UserID: user.Hex(), Role: string(role), SessionID: insert("sessions", bson.M{"revokedAt": nil}).Hex()})
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	asSuper := token(super, authz.Superadmin)

	h := &Handler{DB: db, Billing: &billing.Service{DB: db, Config: platformconfig.New(db), Audit: audit.New(db)}, Guards: authz.New(tokens, &auth.Cookies{Tokens: tokens}, db, nil, nil), Audit: audit.New(db), SiteURL: "https://hostelpalika.com", Now: time.Now}
	router := gin.New()
	router.ContextWithFallback = true
	h.Register(router.Group("/api/v1"))
	call := func(method string, hostel bson.ObjectID, path, tok, body string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1/platform/native-brands/"+hostel.Hex()+"/mail"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s %s = %d %s, want %d", method, path, body, w.Code, w.Body, want)
		}
		var out struct{ Data struct{ Mail map[string]any } }
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out.Data.Mail
	}
	put := func(hostel bson.ObjectID, domain string, want int) map[string]any {
		t.Helper()
		return call("PUT", hostel, "", asSuper, `{"domain":"`+domain+`"}`, want)
	}
	check := func(status string) map[string]any {
		t.Helper()
		v := call("POST", wow, "/check", asSuper, "", 200)
		if v["status"] != status {
			t.Fatalf("status %v, want %s", v, status)
		}
		return v
	}

	call("PUT", wow, "", token(owner, authz.HostelAdmin), `{"domain":"mail.wow.com"}`, 403)
	put(wow, "mail.wow.com", 503) // no key yet
	h.Resend = NewResend("full")
	h.Resend.URL = resend.URL
	for _, bad := range []string{"com", "com.np", "hostelpalika.com", "demo-residency.hostelpalika.com", "softmato.com", "x.softmato.com", "a@wow.com", "mail_1.wow.com"} {
		put(wow, bad, 422)
	}
	for _, own := range []string{"wow.com", "wow.com.np", "mail.demo-residency.hostelpalika.com"} { // their own domain, not only a name under it
		put(wow, own, 200)
	}
	call("PUT", wow, "", asSuper, `{"domain":null}`, 200)
	looks = 0
	call("PUT", wow, "", asSuper, `{}`, 422)
	if v := call("POST", wow, "/check", asSuper, "", 200); v["domain"] != "" || len(list) != 1 {
		t.Fatalf("no domain: %v, list %v", v, list)
	}

	v := put(wow, "Mail.Wow.com", 200)
	if r := v["records"].([]any); v["domain"] != "mail.wow.com" || v["status"] != "PENDING" || len(r) != 2 || r[0].(map[string]any)["priority"] != 10.0 || r[0].(map[string]any)["ok"] != false || list["mail.wow.com"] == "" {
		t.Fatalf("added %v, list %v", v, list)
	}
	put(other, "mail.wow.com", 409)
	put(wow, "mail.wow.com", 200)
	if len(list) != 2 || looks != 2 {
		t.Fatalf("saved twice, added once: %v, looked at %d", list, looks)
	}
	check("PENDING")

	list["mail.wow.com"] = "verified"
	if v := check("ACTIVE"); v["records"].([]any)[1].(map[string]any)["ok"] != true || looks != 3 {
		t.Fatalf("verified %v, looks %d", v, looks)
	}
	if row, err := h.store().ByHostel(ctx, wow); err != nil || row == nil || row.Mail.Status != "ACTIVE" || row.Mail.Domain != "mail.wow.com" {
		t.Fatalf("known at once: %v %v", row, err)
	}

	// The superadmin page draws the domain and its records from the brand itself.
	req := httptest.NewRequest("GET", "/api/v1/platform/native-brands/"+wow.Hex(), nil)
	req.Header.Set("Authorization", "Bearer "+asSuper)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"mail":{"domain":"mail.wow.com","records":[{`) {
		t.Fatalf("the brand's page: %d %s", w.Code, w.Body)
	}

	// Resend not answering says nothing about the domain; a record taken away does.
	down = true
	call("POST", wow, "/check", asSuper, "", 502)
	down = false
	check("ACTIVE")
	list["mail.wow.com"] = "failed"
	check("BROKEN")
	delete(list, "mail.wow.com") // removed by hand in Resend: put back
	check("BROKEN")
	list["mail.wow.com"] = "verified"
	check("ACTIVE")

	// Another domain is saved while Resend still answers about this one: the late answer is dropped.
	domain := func(to string) {
		if _, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": wow}, bson.M{"$set": bson.M{"mail.domain": to}}); err != nil {
			t.Error(err)
		}
	}
	meanwhile = func() { domain("mail.new.com") }
	call("POST", wow, "/check", asSuper, "", 409)
	meanwhile = nil
	if row, err := h.store().ByHostel(ctx, wow); err != nil || row.Mail.Domain != "mail.new.com" {
		t.Fatalf("a late answer brought the old domain back: %+v %v", row.Mail, err)
	}
	domain("mail.wow.com")
	check("ACTIVE")

	// Its own mail. Live: from their domain, in their name. Everything else is untouched.
	type sent struct {
		From    string   `json:"from"`
		HTML    string   `json:"html"`
		ReplyTo string   `json:"reply_to"`
		Subject string   `json:"subject"`
		To      []string `json:"to"`
		Files   []struct {
			Content string `json:"content"`
		} `json:"attachments"`
	}
	var box []sent
	refusals, refuses, fails := 0, false, func() {}
	mails := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		if strings.Contains(string(raw), "@mail.wow.com") && (refuses || list["mail.wow.com"] != "verified") {
			refusals++
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"statusCode":403,"name":"validation_error","message":"The mail.wow.com domain is not verified. Please, add and verify your domain"}`))
			return
		}
		if strings.Contains(string(raw), "Fails") {
			fails()
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		page := []sent{}
		if json.Unmarshal(raw, &page) != nil {
			page = []sent{{}}
			_ = json.Unmarshal(raw, &page[0])
		}
		box = append(box, page...)
		_, _ = w.Write([]byte(`{"id":"1","data":[]}`))
	}))
	defer mails.Close()
	sender := email.NewSender("key", "hostelpalika.com", "", db)
	sender.URL, sender.Outbound = mails.URL, "https://hostelpalika.com"
	h.Mail = sender
	opens := true
	h.Opens = func(context.Context, string) bool { return opens }
	insert("hostels", bson.M{"_id": wow, "name": "Wow Residency", "ownerId": owner, "slug": "wow"})
	if _, err := db.Collection("users").UpdateByID(ctx, owner, bson.M{"$set": bson.M{"email": "owner@wow.test"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Collection("users").UpdateByID(ctx, super, bson.M{"$set": bson.M{"email": "super@ours.test"}}); err != nil {
		t.Fatal(err)
	}
	stage := func(set bson.M) {
		t.Helper()
		if _, err := db.Collection(nativebrand.Collection).UpdateOne(ctx, bson.M{"hostelId": wow}, bson.M{"$set": set}); err != nil {
			t.Fatal(err)
		}
		h.store().Forget()
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	bill := email.Message{HostelID: wow.Hex(), Category: email.Billing, To: []string{"r@wow.test"}, Subject: "Bill", HTML: "https://hostelpalika.com/login", Attachments: []email.Attachment{{Content: []byte("pdf"), Filename: "a.pdf"}}}
	with := func(change func(m *email.Message)) email.Message { m := bill; change(&m); return m }
	from := func(m email.Message, want string) sent {
		t.Helper()
		box = nil
		if r := sender.Send(ctx, m); !r.Sent {
			t.Fatalf("not sent: %+v", r)
		}
		if want == "" {
			if len(box) != 0 {
				t.Fatalf("went, and should wait: %+v", box)
			}
			return sent{}
		}
		if len(box) != 1 || !strings.HasSuffix(box[0].From, "@"+want+">") {
			t.Fatalf("from %+v, want %s", box, want)
		}
		return box[0]
	}
	waiting := func(want int64) {
		t.Helper()
		if n, err := db.Collection("heldmails").CountDocuments(ctx, bson.M{}); err != nil || n != want {
			t.Fatalf("%d mails wait, want %d (%v)", n, want, err)
		}
	}

	from(bill, "hostelpalika.com") // still setting up
	stage(bson.M{"stage": "LIVE", "period": bson.M{"cycle": "monthly", "start": now.Add(-time.Hour), "end": now.Add(240 * time.Hour)}, "brand": bson.M{"color": "#7a1f2b", "name": "Wow Residency", "supportEmail": "help@wow.test"}, "web.host": "portal.wow.com", "web.status": "ACTIVE"})
	if m := from(bill, "mail.wow.com"); m.From != "Wow Residency Billing <billing@mail.wow.com>" || m.ReplyTo != "help@wow.test" || m.HTML != "https://portal.wow.com/login" {
		t.Fatalf("a client's bill: %+v", m)
	}
	// Their name stands where ours does, but not in the credit line, and not in our own mail.
	named := func(m *email.Message) {
		m.Subject, m.HTML = "Reset your HostelPalika password", "<p>HostelPalika</p>Sent by HostelPalika"
	}
	stage(bson.M{"brand.name": "Wow &\r\nTwo"})
	if m := from(with(named), "mail.wow.com"); m.Subject != "Reset your Wow & Two password" || m.HTML != "<p>Wow &amp; Two</p>Sent by HostelPalika" || m.From != "Wow & Two Billing <billing@mail.wow.com>" {
		t.Fatalf("in their name: %+v", m)
	}
	if m := from(with(func(m *email.Message) { named(m); m.Ours = true }), "hostelpalika.com"); m.Subject != "Reset your HostelPalika password" || strings.Contains(m.HTML, "Wow") {
		t.Fatalf("our own mail in their name: %+v", m)
	}
	stage(bson.M{"brand.name": "Wow Residency"})
	// A package whose mail we send: our address, their name and their replies.
	stage(bson.M{"mail.domain": "", "parts": bson.A{}})
	if m := from(bill, "hostelpalika.com"); m.From != "Wow Residency Billing <billing@hostelpalika.com>" || m.ReplyTo != "help@wow.test" {
		t.Fatalf("a client's bill from ours: %+v", m)
	}
	if m := from(with(func(m *email.Message) { m.Category = email.NoReply }), "hostelpalika.com"); m.ReplyTo != "" {
		t.Fatalf("nobody answers this one: %+v", m)
	}
	stage(bson.M{"mail.domain": "mail.wow.com", "parts": bson.A{"mail"}})
	if m := from(with(func(m *email.Message) { m.Ours = true }), "hostelpalika.com"); strings.Contains(m.From, "Wow") {
		t.Fatalf("our own mail in their name: %+v", m)
	}
	from(with(func(m *email.Message) { m.HostelID = other.Hex() }), "hostelpalika.com")
	button := func(m *email.Message) { m.HTML = email.CTAButton("https://hostelpalika.com/login", "Pay") }
	if m := from(with(button), "mail.wow.com"); !strings.Contains(m.HTML, "background:#7a1f2b;") || strings.Contains(m.HTML, "#0a8a4b") {
		t.Fatalf("the button is not in their colour: %s", m.HTML)
	}
	if m := from(with(func(m *email.Message) { button(m); m.Ours = true }), "hostelpalika.com"); !strings.Contains(m.HTML, "background:#0a8a4b;") {
		t.Fatalf("our own button is not green: %s", m.HTML)
	}
	stage(bson.M{"brand.supportEmail": ""})
	if m := from(bill, "mail.wow.com"); m.ReplyTo != from(with(func(m *email.Message) { m.Ours = true }), "hostelpalika.com").ReplyTo {
		t.Fatalf("no support address, so replies are ours: %+v", m)
	}

	// Its records go between two checks. The first mail finds out and waits; a code and an SOS
	// leave from ours; another hostel's mail in the same page is not stopped.
	list["mail.wow.com"] = "failed"
	page := sender.SendBatch(ctx, []email.Message{bill, with(func(m *email.Message) { m.HostelID, m.Subject = other.Hex(), "Other" })})
	if len(page) != 2 || !page[0].Sent || !page[1].Sent || box[len(box)-1].Subject != "Other" {
		t.Fatalf("one broken domain in a page: %+v %+v", page, box)
	}
	waiting(1)
	from(bill, "")
	waiting(2)
	from(with(func(m *email.Message) { m.Category = email.Security }), "hostelpalika.com")
	if m := from(with(func(m *email.Message) { m.Urgent = true }), "hostelpalika.com"); !strings.HasPrefix(m.From, "Wow Residency Billing <") {
		t.Fatalf("an SOS from ours, still in their name: %+v", m)
	}

	// The job says so once a day, to superadmin and the owner, from ours.
	watch := func(told int, went int) {
		t.Helper()
		out, err := h.WatchMail(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if a, _ := out.Get("told"); a != told {
			t.Fatalf("told %v, want %d", a, told)
		}
		if a, _ := out.Get("sent"); a != went {
			t.Fatalf("sent %v, want %d", a, went)
		}
	}
	box = nil
	watch(1, 0)
	if len(box) != 2 || box[0].To[0] != "super@ours.test" || box[1].To[0] != "owner@wow.test" || !strings.Contains(box[1].HTML, "resend._domainkey") || !strings.HasSuffix(box[1].From, "@hostelpalika.com>") {
		t.Fatalf("told %+v", box)
	}
	watch(0, 0)
	waiting(2)

	// Our record says it works and Resend says no: the first mail finds out, and the rest are not tried.
	stage(bson.M{"mail.status": "ACTIVE"})
	refusals = 0
	if n, err := sender.Release(ctx); n != 0 || err != nil || refusals != 1 {
		t.Fatalf("broken again: %d went, asked %d times, %v", n, refusals, err)
	}
	waiting(2)

	// Resend's list says it works and Resend still refuses it: people are told, and a mail that
	// waits again keeps its first day, so its week ends.
	first := now.Add(-6 * 24 * time.Hour)
	if _, err := db.Collection("heldmails").UpdateMany(ctx, bson.M{}, bson.M{"$set": bson.M{"createdAt": first}}); err != nil {
		t.Fatal(err)
	}
	list["mail.wow.com"], refuses = "verified", true
	stage(bson.M{"mail.toldOn": nil})
	box = nil
	watch(1, 0)
	if len(box) != 2 || !strings.Contains(box[1].HTML, "refuses it") {
		t.Fatalf("told %+v", box)
	}
	if n, err := db.Collection("heldmails").CountDocuments(ctx, bson.M{"createdAt": first}); err != nil || n != 2 {
		t.Fatalf("%d mails kept their first day, want 2 (%v)", n, err)
	}
	list["mail.wow.com"], refuses = "failed", false

	// The standby kept one too: the row as Mongoose writes `HeldMail.ts`.
	if _, err := db.Collection("heldmails").InsertOne(ctx, bson.M{"__v": 0, "createdAt": now, "hostelId": wow, "mail": bson.M{
		"attachments": bson.A{bson.M{"content": bson.Binary{Data: []byte("pdf")}, "filename": "a.pdf"}}, "category": "billing", "html": "<p>x</p>",
		"replyTo": "", "subject": "From the standby", "to": bson.A{"a@b.test"}, "unsubscribe": nil}}); err != nil {
		t.Fatal(err)
	}

	// Back: what waited goes, whole, and only once.
	list["mail.wow.com"] = "verified"
	box = nil
	watch(0, 3)
	if last := box[len(box)-1]; last.Subject != "From the standby" || last.From != box[0].From || len(last.Files) != 1 || last.Files[0].Content != "cGRm" {
		t.Fatalf("from the standby: %+v", last)
	}
	if len(box) != 3 || box[0].From != "Wow Residency Billing <billing@mail.wow.com>" || box[0].HTML != "https://portal.wow.com/login" || len(box[0].Files) != 1 || box[0].Files[0].Content != "cGRm" {
		t.Fatalf("after the wait: %+v", box)
	}
	waiting(0)
	watch(0, 0)

	// Their web address stops answering. Once is nothing; after twice their links open on ours and
	// people are told, once a day. When it answers again it is theirs by itself.
	link := func(site string) {
		t.Helper()
		if m := from(bill, "mail.wow.com"); m.HTML != site+"/login" {
			t.Fatalf("a link opens on %s, want %s", m.HTML, site)
		}
	}
	opens = false
	watch(0, 0)
	link("https://portal.wow.com")
	box = nil
	watch(1, 0)
	if len(box) != 2 || box[0].To[0] != "super@ours.test" || box[1].To[0] != "owner@wow.test" || !strings.Contains(box[1].HTML, "clients.hostelpalika.com") {
		t.Fatalf("told %+v", box)
	}
	link("https://hostelpalika.com")
	watch(0, 0)
	opens = true
	watch(0, 0)
	link("https://portal.wow.com")

	// The job's time runs out while a mail is on its way and does not go: it is kept.
	list["mail.wow.com"] = "failed"
	from(with(func(m *email.Message) { m.Subject = "Fails" }), "")
	list["mail.wow.com"] = "verified"
	stage(bson.M{"mail.status": "ACTIVE"})
	short, stop := context.WithCancel(ctx)
	fails = stop
	if n, _ := sender.Release(short); n != 0 || short.Err() == nil {
		t.Fatalf("went %d, and the job's time is %v", n, short.Err())
	}
	waiting(1)
	if _, err := db.Collection("heldmails").DeleteMany(ctx, bson.M{}); err != nil {
		t.Fatal(err)
	}

	// Switched off while something waits: it goes as ours.
	list["mail.wow.com"] = "failed"
	watch(0, 0) // the same day, so nobody is told again
	from(bill, "")
	stage(bson.M{"offAt": now.Add(-time.Minute)})
	box = nil
	watch(0, 1)
	if len(box) != 1 || !strings.HasSuffix(box[0].From, "@hostelpalika.com>") {
		t.Fatalf("after Off: %+v", box)
	}
	list["mail.wow.com"] = "verified"

	// The sender follows the brand's life: grace is still theirs, unpaid is ours, paid again is theirs.
	check("ACTIVE")
	for _, step := range []struct {
		ends time.Duration
		from string
	}{{240 * time.Hour, "mail.wow.com"}, {-24 * time.Hour, "mail.wow.com"}, {-6 * 24 * time.Hour, "hostelpalika.com"}, {240 * time.Hour, "mail.wow.com"}, {-60 * 24 * time.Hour, "hostelpalika.com"}} {
		stage(bson.M{"offAt": nil, "period.end": now.Add(step.ends)})
		from(bill, step.from)
	}

	put(wow, "mail.demo-residency.hostelpalika.com", 200)
	if list["mail.wow.com"] != "" || list["mail.demo-residency.hostelpalika.com"] == "" {
		t.Fatalf("moved %v", list)
	}
	check("PENDING")
	// A new domain has never worked: its mail goes from ours, and nobody is told that it stopped.
	stage(bson.M{"mail.toldOn": nil, "period.end": now.Add(240 * time.Hour)})
	from(bill, "hostelpalika.com")
	watch(0, 0)
	call("PUT", wow, "", asSuper, `{"domain":null}`, 200)
	if row, err := h.store().ByHostel(ctx, wow); len(list) != 1 || err != nil || row.Mail.Domain != "" {
		t.Fatalf("taken away: %v %v %v", list, row, err)
	}
}
