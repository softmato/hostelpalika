// Package email is packages/shared/src/email: the Resend sender, the sender
// identity (domain from env, mailboxes and name from site config), the shared
// HTML layout and the templates, ported as each module needs them.
package email

import (
	"bytes"
	"context"
	cryptorand "crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"golang.org/x/sync/singleflight"

	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Category picks the mailbox a message comes from.
type Category string

const (
	Info     Category = "info"
	Alert    Category = "alert"
	Billing  Category = "billing"
	Security Category = "security"
	Support  Category = "support"
	NoReply  Category = "noreply"
)

// Shipped local-parts (DEFAULT_MAILBOXES); the local-part equals the category.
var nameSuffix = map[Category]string{Billing: "Billing", Security: "Security", Support: "Support"}

// ShippedDomain is SHIPPED_EMAIL_DOMAIN.
const ShippedDomain = "softmato.com"

// Identity is EmailIdentity.
type Identity struct {
	Domain     string
	Mailboxes  map[Category]string
	ReplyTo    string
	SenderName string
}

// From is fromHeaderFor: "" when there is no domain (email switched off).
func (id Identity) From(cat Category) string {
	domain := strings.TrimPrefix(strings.TrimSpace(id.Domain), "@")
	if domain == "" {
		return ""
	}
	mailbox := id.Mailboxes[cat]
	if mailbox == "" {
		mailbox = string(cat)
	}
	// Strip header-breaking characters before falling back (admin-editable field).
	cleaned := strings.TrimSpace(strings.Map(func(r rune) rune {
		if strings.ContainsRune(`"\,;<>`, r) {
			return -1
		}
		return r
	}, id.SenderName))
	if cleaned == "" {
		cleaned = PlatformName
	}
	name := cleaned
	if s := nameSuffix[cat]; s != "" {
		name += " " + s
	}
	return name + " <" + strings.TrimSpace(mailbox) + "@" + domain + ">"
}

// ReplyToFor is replyToFor: configured, else info@ on the sending domain; never for noreply.
func (id Identity) ReplyToFor(cat Category) string {
	if cat == NoReply {
		return ""
	}
	if r := strings.TrimSpace(id.ReplyTo); r != "" {
		return r
	}
	domain := strings.TrimPrefix(strings.TrimSpace(id.Domain), "@")
	if domain == "" {
		return ""
	}
	mailbox := id.Mailboxes[Info]
	if mailbox == "" {
		mailbox = "info"
	}
	return strings.TrimSpace(mailbox) + "@" + domain
}

// Result is SendEmailResult. Reason: "not_configured" | "send_failed".
type Result struct {
	Sent   bool
	Held   bool // it waits (held.go), and counts as sent
	ID     string
	Reason string
	Detail string
	// Not sent, and not because of the mail: it may go later. full: a limit was reached.
	later, full bool
}

// Message is SendEmailInput, attachments aside.
type Message struct {
	Category Category // "" = info
	To       []string
	Subject  string
	HTML     string
	ReplyTo  string
	// Attachments ride on Send only; Resend's batch endpoint takes none.
	Attachments []Attachment
	// Unsubscribe is for optional mail only: a footer line (PageURL) and the
	// RFC 8058 List-Unsubscribe headers (OneClickURL).
	Unsubscribe *Unsubscribe
	// HostelID is the hostel the mail is about: it wears that hostel's look (BrandEmail) and
	// opens on its address. "" with a password reset or a code asked for on our own site.
	HostelID string
	// Ours is HostelPalika writing for itself: our look, though its links still open on the
	// hostel's address when it is about one. TestEveryMailSaysWhose holds every mail to one
	// of the two. TS: EmailFrom.
	Ours bool
	// Urgent: somebody is in danger without it (an SOS). It and Security mail never wait.
	Urgent bool
	// waited: it comes from the waiting line, which puts it back itself. since: its first day there.
	waited bool
	since  time.Time
	// fromName is the client's name on its own mail, from any domain and by any way (dress).
	fromName string
}

// between is a mail's From and Reply-To under an identity.
func (m Message) between(id Identity) (from, replyTo string) {
	cat := m.Category
	if cat == "" {
		cat = Info
	}
	if replyTo = m.ReplyTo; replyTo == "" {
		replyTo = id.ReplyToFor(cat)
	}
	if m.fromName != "" {
		id.SenderName = m.fromName
	}
	return id.From(cat), replyTo
}

type Unsubscribe struct {
	OneClickURL string `bson:"oneClickUrl"`
	PageURL     string `bson:"pageUrl"`
}

// Attachment is EmailAttachment; Filename includes the extension.
type Attachment struct {
	Content  []byte `bson:"content"`
	Filename string `bson:"filename"`
}

// WithUnsubscribeLine puts the line in the layout's slot, or appends it to a bare fragment.
func WithUnsubscribeLine(html, pageURL string) string {
	line := `<a href="` + strings.ReplaceAll(pageURL, "&", "&amp;") + `" style="color:inherit;text-decoration:underline;">Unsubscribe or choose which emails you get</a>`
	if strings.Contains(html, UnsubscribeSlot) {
		return strings.Replace(html, UnsubscribeSlot, "<br>"+line, 1)
	}
	return html + `<p style="margin-top:24px;font-size:12px;line-height:18px;color:#71717a;">` + line + `</p>`
}

// body is messageBody: one message as Resend takes it.
func body(m Message, from, replyTo string) map[string]any {
	b := map[string]any{"from": from, "to": m.To, "subject": m.Subject, "html": m.HTML}
	if m.Unsubscribe != nil {
		b["html"] = WithUnsubscribeLine(m.HTML, m.Unsubscribe.PageURL)
		b["headers"] = map[string]string{
			"List-Unsubscribe":      "<" + m.Unsubscribe.OneClickURL + ">",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		}
	}
	if replyTo != "" {
		b["reply_to"] = replyTo
	}
	return b
}

// Sender sends through Resend with the configured identity.
type Sender struct {
	APIKey  string // RESEND_API_KEY
	Domain  string // EMAIL_DOMAIN
	ReplyTo string // EMAIL_REPLY_TO, the fallback identity's reply address
	DB      *mongo.Database
	HTTP    *http.Client
	URL     string // tests point this at a fake; the batch endpoint is URL + "/batch"
	// BREVO_API_KEY: the way out when Resend takes no more (spare.go). "" = there is none.
	BrevoKey, BrevoURL string
	// For opt-out links: JWT_ACCESS_SECRET signs the token, Outbound is OutboundURL().
	PrefSecret, Outbound string
	// Branding is brandingForHostel, wired by the router (the email package
	// cannot import modules). Nil or a nil answer leaves the mail as laid out.
	Branding func(ctx context.Context, hostelID string) *Brand

	mu       sync.Mutex
	cached   *Identity
	cachedAt time.Time
	group    singleflight.Group

	brevoMu      sync.Mutex
	brevoAt      time.Time
	brevoCredits int
	brevoFree    bool
}

func NewSender(apiKey, domain, replyTo string, db *mongo.Database) *Sender {
	return &Sender{APIKey: apiKey, Domain: domain, ReplyTo: replyTo, DB: db,
		HTTP: &http.Client{Timeout: 15 * time.Second}, URL: "https://api.resend.com/emails", BrevoURL: "https://api.brevo.com/v3"}
}

const identityTTL = time.Minute

var (
	mailboxRe = regexp.MustCompile(`(?i)^$|^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$`)
	domainRe  = regexp.MustCompile(`(?i)^$|^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$`)
)

// Identity is loadEmailIdentity: site config's `email` section, read at most
// once a minute, concurrent misses sharing one read; any failure → fallback.
func (s *Sender) Identity(ctx context.Context) Identity {
	s.mu.Lock()
	if s.cached != nil && time.Since(s.cachedAt) < identityTTL {
		id := *s.cached
		s.mu.Unlock()
		return id
	}
	s.mu.Unlock()
	v, _, _ := s.group.Do("identity", func() (any, error) {
		id := s.readIdentity(context.WithoutCancel(ctx))
		s.mu.Lock()
		s.cached, s.cachedAt = &id, time.Now()
		s.mu.Unlock()
		return id, nil
	})
	return v.(Identity)
}

func (s *Sender) fallback() Identity {
	d := s.Domain
	if d == "" {
		d = ShippedDomain
	}
	return Identity{Domain: d, Mailboxes: map[Category]string{}, ReplyTo: strings.TrimSpace(s.ReplyTo), SenderName: PlatformName}
}

func (s *Sender) readIdentity(ctx context.Context) Identity {
	fb := s.fallback()
	if s.DB == nil {
		return fb
	}
	var row struct {
		Value bson.Raw `bson:"value"`
	}
	err := s.DB.Collection("platformsettings").FindOne(ctx, bson.D{{Key: "key", Value: "email"}}).Decode(&row)
	if err != nil && err != mongo.ErrNoDocuments {
		return fb
	}
	cfg := emailSection(row.Value) // nil on no row or a row the schema refuses → defaults
	get := func(k string) string { return cfg[k] }
	domain := s.Domain
	if domain == "" {
		domain = get("domain")
	}
	if domain == "" {
		domain = ShippedDomain
	}
	id := Identity{Domain: domain, Mailboxes: map[Category]string{}, ReplyTo: get("replyTo"), SenderName: get("senderName")}
	for _, c := range []Category{Alert, Billing, Info, NoReply, Security, Support} {
		id.Mailboxes[c] = get(string(c) + "Mailbox")
	}
	if id.ReplyTo == "" {
		id.ReplyTo = fb.ReplyTo
	}
	if id.SenderName == "" {
		id.SenderName = PlatformName // identity.siteName is pinned to the platform name
	}
	return id
}

// emailSection is emailSchema.safeParse: trimmed strings with their limits;
// any failure means the whole section falls back to defaults, as coerceSection does.
func emailSection(raw bson.Raw) map[string]string {
	if raw == nil {
		return nil
	}
	var m map[string]any
	if bson.Unmarshal(raw, &m) != nil {
		return nil
	}
	out := map[string]string{}
	for _, k := range []string{"alertMailbox", "billingMailbox", "domain", "infoMailbox", "noreplyMailbox", "replyTo", "securityMailbox", "senderName", "supportMailbox"} {
		v, present := m[k]
		if !present { // .default(""); a null is not a string and fails the section
			continue
		}
		str, ok := v.(string)
		if !ok {
			return nil
		}
		str = strings.TrimSpace(str)
		switch {
		case strings.HasSuffix(k, "Mailbox"):
			if len([]rune(str)) > 40 || !mailboxRe.MatchString(str) {
				return nil
			}
		case k == "domain":
			if len([]rune(str)) > 120 || !domainRe.MatchString(str) {
				return nil
			}
		case k == "replyTo":
			if str != "" && !ValidEmail(str) {
				return nil
			}
		case k == "senderName":
			if len([]rune(str)) > 60 {
				return nil
			}
		}
		out[k] = str
	}
	return out
}

var emailRe = regexp.MustCompile(`^([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$`)

// ValidEmail is zod v4's email regex; RE2 has no lookahead, so its two
// (?!…) guards are plain string checks.
func ValidEmail(s string) bool {
	return !strings.HasPrefix(s, ".") && !strings.Contains(s, "..") && emailRe.MatchString(s)
}

// dressed is a mail ready to go: its hostel's look and address on it, from who it leaves, and
// what it was before.
type dressed struct {
	Message
	from Identity
	// theirs is the client's domain it leaves from, "" from ours.
	theirs string
	// held: it waits in the database until that domain works.
	held bool
	// dead: nobody on it can get mail.
	dead   bool
	before Message
}

// words is every word of a text, with a tag and the footer's credit line as one.
var words = regexp.MustCompile(`<[^>]*>|Sent by ` + PlatformName + `|[^ \n<>]+`)

// ourAddress: the word is a link or a mail address.
var ourAddress = regexp.MustCompile(`://|@|` + PlatformName + `\.[A-Za-z]`)

// inTheirName puts a client's name where ours stands in its own mail. The footer still says who
// sent it, and links and addresses stay. TS: inTheirName, with the same cases in its test.
func inTheirName(text, name string) string {
	return words.ReplaceAllStringFunc(text, func(word string) string {
		if word[0] == '<' || strings.HasPrefix(word, "Sent by ") || ourAddress.MatchString(word) {
			return word
		}
		return strings.ReplaceAll(word, PlatformName, name)
	})
}

// dress gives a mail its hostel's look, its sender, and where its links open. Every link is
// made on our address and turned here, so no mail can be missed. TS: dressEmail.
func (s *Sender) dress(ctx context.Context, m Message, id Identity, looks map[string]*Brand) dressed {
	to := s.reachable(ctx, m)
	if len(to) == 0 && len(m.To) > 0 {
		return dressed{Message: m, dead: true}
	}
	m.To = to
	d := dressed{Message: m, from: id, before: m}
	if m.HostelID == "" {
		return d
	}
	if s.DB != nil {
		colour := colorBrand
		if !m.Ours {
			client, err := nativebrand.For(s.DB).Client(ctx, m.HostelID)
			if err != nil {
				slog.WarnContext(ctx, "native brands: mail left from our domain", "err", err)
			}
			if client != nil {
				d.fromName = strings.Join(strings.Fields(client.Brand.Name), " ") // no line break in a header
				if client.Brand.Color != "" {
					colour = client.Brand.Color
				}
				if m.ReplyTo == "" && m.Category != NoReply {
					d.ReplyTo = client.Brand.SupportEmail
				}
				switch client.Mail.Route(m.Urgent || m.Category == Security) {
				case nativebrand.Theirs:
					d.theirs = client.Mail.Domain
					d.from.Domain = client.Mail.Domain
					// A client without a support address gets its replies at ours: nobody reads
					// a mailbox on their mail domain.
					d.from.ReplyTo = id.ReplyToFor(Info)
				case nativebrand.Hold:
					err := s.hold(ctx, m)
					if err == nil {
						d.held = true
						return d
					}
					slog.ErrorContext(ctx, "native brands: mail not kept, so it left from our domain", "hostelId", m.HostelID, "err", err)
				}
			}
		}
		site := nativebrand.For(s.DB).Site(ctx, m.HostelID, s.Outbound)
		d.HTML = strings.ReplaceAll(nativebrand.Relink(m.HTML, s.Outbound, site), colorBrand, colour)
		if d.fromName != "" {
			d.Subject, d.HTML = inTheirName(m.Subject, d.fromName), inTheirName(d.HTML, EscapeHTML(d.fromName))
		}
		if u := m.Unsubscribe; u != nil {
			d.Unsubscribe = &Unsubscribe{OneClickURL: nativebrand.Relink(u.OneClickURL, s.Outbound, site), PageURL: nativebrand.Relink(u.PageURL, s.Outbound, site)}
		}
	}
	if m.Ours || s.Branding == nil {
		return d
	}
	look, ok := looks[m.HostelID]
	if !ok {
		look = s.Branding(ctx, m.HostelID)
		looks[m.HostelID] = look
	}
	d.HTML = BrandEmail(d.HTML, look)
	return d
}

// Send is sendEmail: never fails the caller; no key or no domain → not_configured.
func (s *Sender) Send(ctx context.Context, m Message) Result {
	d := s.dress(ctx, m, s.Identity(ctx), map[string]*Brand{})
	if d.held {
		return Result{Sent: true, Held: true} // it goes by itself when the client's domain works again
	}
	if d.dead {
		return Result{Reason: ReasonDead}
	}
	m = d.Message
	cat := m.Category
	if cat == "" {
		cat = Info
	}
	from, replyTo := m.between(d.from)
	if s.APIKey == "" || from == "" {
		slog.InfoContext(ctx, "Resend not configured (RESEND_API_KEY / EMAIL_DOMAIN); email not sent.",
			"action", "email_skipped", "category", cat, "subject", m.Subject)
		return Result{Reason: "not_configured"}
	}
	payload := body(m, from, replyTo)
	if len(m.Attachments) > 0 {
		list := make([]map[string]string, len(m.Attachments))
		for i, a := range m.Attachments {
			list[i] = map[string]string{"content": base64.StdEncoding.EncodeToString(a.Content), "filename": a.Filename}
		}
		payload["attachments"] = list
	}
	b, _ := json.Marshal(payload)
	res, err := s.post(ctx, s.URL, b, cryptorand.Text(), 2)
	if err != nil {
		return s.spare(ctx, d, 0, err.Error())
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if s.refused(ctx, res.StatusCode, raw, d.theirs) {
		return s.Send(ctx, d.before)
	}
	if busy(res.StatusCode) {
		return s.spare(ctx, d, res.StatusCode, string(raw))
	}
	if !taken(res.StatusCode) {
		slog.ErrorContext(ctx, fmt.Sprintf("Resend returned %d", res.StatusCode), "action", "email_send_failed", "category", cat, "from", from, "subject", m.Subject)
		return Result{Reason: "send_failed", Detail: string(raw)}
	}
	var sent struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(raw, &sent)
	slog.InfoContext(ctx, "Email dispatched via Resend.", "action", "email_sent", "category", cat, "from", from, "subject", m.Subject, "emailId", sent.ID)
	return Result{Sent: true, ID: sent.ID}
}

// post retries a 429 after its retry-after (capped at 2 s), twice, as postToResend. A day's or
// month's limit is a 429 too, and no second helps it. Resend sends what comes with one key once,
// so no answer is asked once more with the same key: the mail may be there already.
func (s *Sender) post(ctx context.Context, url string, body []byte, key string, retries int) (*http.Response, error) {
	send := func() (*http.Response, error) {
		req, err := http.NewRequestWithContext(context.WithoutCancel(ctx), http.MethodPost, url, bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+s.APIKey)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		return s.HTTP.Do(req)
	}
	res, err := send()
	if err != nil {
		res, err = send()
	}
	if err != nil || res.StatusCode != http.StatusTooManyRequests && res.StatusCode != http.StatusConflict || retries <= 0 {
		return res, err
	}
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	_ = res.Body.Close()
	if bytes.Contains(raw, []byte("quota_exceeded")) {
		res.Body = io.NopCloser(bytes.NewReader(raw))
		return res, nil
	}
	wait := 1.0
	if ra, _ := strconv.ParseFloat(res.Header.Get("retry-after"), 64); ra > 0 {
		wait = min(ra, 2)
	}
	select {
	case <-time.After(time.Duration((wait + rand.Float64()*0.5) * float64(time.Second))):
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	return s.post(ctx, url, body, key, retries-1)
}

// taken: Resend has the mail. A 409 is its answer while our first try with that key is still at work.
func taken(status int) bool {
	return status >= 200 && status <= 299 || status == http.StatusConflict
}

// batchLimit is Resend's per-request cap.
const batchLimit = 100

// SendBatch is sendEmailBatch: one request per hundred, one Result per message, in order.
func (s *Sender) SendBatch(ctx context.Context, msgs []Message) []Result {
	results := make([]Result, 0, len(msgs))
	if len(msgs) == 0 {
		return results
	}
	id := s.Identity(ctx)
	brands := map[string]*Brand{}
	for start := 0; start < len(msgs); start += batchLimit {
		var all, slice []dressed
		for _, m := range msgs[start:min(start+batchLimit, len(msgs))] {
			d := s.dress(ctx, m, id, brands)
			all = append(all, d)
			if !d.held && !d.dead {
				slice = append(slice, d)
			}
		}
		// One result per message, in order, with a held one answered as sent.
		answer := func(of func(i int) Result) {
			next := 0
			for _, d := range all {
				if d.held {
					results = append(results, Result{Sent: true})
					continue
				}
				if d.dead {
					results = append(results, Result{Reason: ReasonDead})
					continue
				}
				results = append(results, of(next))
				next++
			}
		}
		fail := func(reason, detail string) {
			answer(func(int) Result { return Result{Reason: reason, Detail: detail} })
		}
		if len(slice) == 0 {
			fail("", "")
			continue
		}
		bodies := make([]map[string]any, 0, len(slice))
		theirs := false
		for _, d := range slice {
			m, id := d.Message, d.from
			theirs = theirs || d.theirs != ""
			from, replyTo := m.between(id)
			if from == "" {
				break
			}
			bodies = append(bodies, body(m, from, replyTo))
		}
		if s.APIKey == "" || len(bodies) != len(slice) {
			slog.InfoContext(ctx, "Resend not configured (RESEND_API_KEY / EMAIL_DOMAIN); batch not sent.", "action", "email_skipped", "count", len(slice))
			fail("not_configured", "")
			continue
		}
		b, _ := json.Marshal(bodies)
		res, err := s.post(ctx, s.URL+"/batch", b, cryptorand.Text(), 2)
		if err != nil {
			answer(func(i int) Result { return s.spare(ctx, slice[i], 0, err.Error()) })
			continue
		}
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		_ = res.Body.Close()
		if theirs && res.StatusCode == http.StatusForbidden && domainGone.Match(raw) || len(slice) > 1 && !taken(res.StatusCode) && !busy(res.StatusCode) {
			// One client's broken domain or one bad address refuses the whole page, so each goes on its own.
			answer(func(i int) Result { return s.Send(ctx, slice[i].before) })
			continue
		}
		if busy(res.StatusCode) {
			answer(func(i int) Result { return s.spare(ctx, slice[i], res.StatusCode, string(raw)) })
			continue
		}
		if !taken(res.StatusCode) {
			slog.ErrorContext(ctx, fmt.Sprintf("Resend returned %d", res.StatusCode), "action", "email_batch_failed", "count", len(slice))
			fail("send_failed", string(raw))
			continue
		}
		var payload struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		_ = json.Unmarshal(raw, &payload)
		slog.InfoContext(ctx, "Email batch dispatched via Resend.", "action", "email_batch_sent", "count", len(slice))
		answer(func(i int) Result {
			r := Result{Sent: true}
			if i < len(payload.Data) {
				r.ID = payload.Data[i].ID
			}
			return r
		})
	}
	return results
}

// ResetIdentity is resetEmailIdentityCache: a site-config save of `email` or
// `identity` shows in the next email, not the next minute.
func (s *Sender) ResetIdentity() {
	s.mu.Lock()
	s.cached = nil
	s.mu.Unlock()
}
