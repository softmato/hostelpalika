package nativebranding

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"golang.org/x/net/publicsuffix"

	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Resend's list of the domains we may send from (docs/NATIVE_BRANDING.md §7). It needs a key
// with full access, which is why it is not the key mail is sent with.
type Resend struct {
	Key, URL string
	HTTP     *http.Client
}

// NewResend is nil until its key is there.
func NewResend(key string) *Resend {
	if key == "" {
		return nil
	}
	return &Resend{Key: key, URL: "https://api.resend.com", HTTP: &http.Client{Timeout: 15 * time.Second}}
}

type resendDomain struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Status  string `json:"status"`
	Records []struct {
		Name     string `json:"name"`
		Priority int    `json:"priority"`
		Status   string `json:"status"`
		Type     string `json:"type"`
		Value    string `json:"value"`
	} `json:"records"`
}

var errNoSuchDomain = errors.New("resend: no such domain")

func (r *Resend) call(ctx context.Context, method, path string, body, out any) error {
	var raw []byte
	if body != nil {
		var err error
		if raw, err = json.Marshal(body); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, r.URL+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+r.Key)
	req.Header.Set("Content-Type", "application/json")
	res, err := r.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode >= 300 {
		var said struct {
			Message string `json:"message"`
		}
		_ = json.NewDecoder(res.Body).Decode(&said)
		if res.StatusCode == http.StatusNotFound {
			return errNoSuchDomain
		}
		return fmt.Errorf("resend %s: %d %s", method, res.StatusCode, said.Message)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// add is safe to repeat: one that is there already is used.
func (r *Resend) add(ctx context.Context, name string) (*resendDomain, error) {
	var list struct {
		Data []resendDomain `json:"data"`
	}
	if err := r.call(ctx, http.MethodGet, "/domains", nil, &list); err != nil {
		return nil, err
	}
	for _, d := range list.Data {
		if d.Name == name {
			return r.get(ctx, d.ID)
		}
	}
	var made resendDomain
	err := r.call(ctx, http.MethodPost, "/domains", gin.H{"name": name}, &made)
	return &made, err
}

func (r *Resend) get(ctx context.Context, id string) (*resendDomain, error) {
	var d resendDomain
	return &d, r.call(ctx, http.MethodGet, "/domains/"+id, nil, &d)
}

func (r *Resend) remove(ctx context.Context, id string) error {
	if err := r.call(ctx, http.MethodDelete, "/domains/"+id, nil, nil); !errors.Is(err, errNoSuchDomain) {
		return err
	}
	return nil
}

type mailView struct {
	Domain  string                   `json:"domain"`
	Records []nativebrand.MailRecord `json:"records"`
	Status  string                   `json:"status"`
}

func viewMail(m nativebrand.Mail) mailView {
	v := mailView{Domain: m.Domain, Records: m.Records, Status: m.Status}
	if v.Records == nil {
		v.Records = []nativebrand.MailRecord{}
	}
	return v
}

var (
	errMailDomain = httpx.NewError(422, "INVALID_DOMAIN", "Use their domain or a name under it, like wowresidency.com or mail.wowresidency.com.", nil)
	// They pay for mail from their own domain, and until it works it goes from ours.
	errMailNotReady    = httpx.NewError(409, "MAIL_NOT_READY", "Their mail domain is not working yet. Connect it first, then go live.", nil)
	errAddressNotReady = httpx.NewError(409, "ADDRESS_NOT_READY", "Their address is not working yet. Connect it first, then go live.", nil)
	errNotApproved     = httpx.NewError(409, "NATIVE_NOT_APPROVED", "The owner tries it and approves it first, and pays the rest of the setup.", nil)
	errNotSigned       = httpx.NewError(409, "AGREEMENT_NOT_SIGNED", "The owner has not signed the agreement yet.", nil)
	errMailNotRented   = httpx.NewError(409, "MAIL_NOT_IN_PACKAGE", "This package's mail is sent from our own domain. Add their own domain to the package first.", nil)
	errMailStillThere  = httpx.NewError(409, "MAIL_DOMAIN_CONNECTED", "Mail still leaves from their domain. Remove the mail domain first.", nil)
	errMailChanged     = httpx.NewError(409, "MAIL_CHANGED", "The mail domain was just changed. Load this page again.", nil)
	errNoResend        = httpx.NewError(503, "RESEND_NOT_CONNECTED", "Resend is not connected yet, so a mail domain cannot be added.", nil)
	errResend          = httpx.NewError(502, "RESEND_FAILED", "Resend did not take this domain. Try again.", nil)
)

// mailable: somebody's own domain, or a name under it. Resend's records sit on `send.` and
// `resend._domainkey.` below it, so the mailboxes they have on it stay as they are. Of ours,
// only a client's `mail.` name.
func (h *Handler) mailable(domain string) bool {
	_, err := publicsuffix.EffectiveTLDPlusOne(domain)
	ours := domain == h.domain() || h.ours(domain) && !strings.HasPrefix(domain, "mail.")
	return err == nil && hostRe.MatchString("x."+domain) && !ours && !strings.HasSuffix("."+domain, ".softmato.com")
}

// setMail is the domain a client's mail is sent from; null takes it away.
func (h *Handler) setMail(c *gin.Context) {
	row, ok := h.brandOf(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	domain := ""
	if v, present := f.M["domain"]; !present || v != nil {
		domain, _ = f.Str("domain", valid.S{Trim: true, Lower: true, Max: 253})
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	switch {
	case domain == "":
	case !row.Has(plans.NativeMail):
		err = errMailNotRented
	case !h.mailable(domain):
		err = errMailDomain
	case h.Resend == nil:
		err = errNoResend
	default:
		// Two clients on one domain could send as each other.
		var other nativebrand.Row
		if e := h.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "mail.domain", Value: domain}, {Key: "hostelId", Value: bson.D{{Key: "$ne", Value: row.HostelID}}}}).Decode(&other); e == nil {
			err = httpx.NewError(409, "DOMAIN_TAKEN", "Another client sends from this domain.", nil)
		} else if !errors.Is(e, mongo.ErrNoDocuments) {
			err = e
		}
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if domain != row.Mail.Domain {
		old := row.Mail
		row.Mail = nativebrand.Mail{Domain: domain}
		if err = h.saveMail(c, row, old.Domain); err == nil {
			err = h.changed(c, row.HostelID, "NATIVE_BRAND_MAIL_CHANGED", bson.D{{Key: "from", Value: orNull(old.Domain)}, {Key: "to", Value: orNull(domain)}})
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		if old.ResendID != "" && h.Resend != nil {
			if err := h.Resend.remove(c.Request.Context(), old.ResendID); err != nil {
				// Nothing is sent from it any more. It only stays in Resend's list.
				slog.ErrorContext(c, "native brands: old mail domain left in resend", "domain", old.Domain, "err", err)
			}
		}
	}
	h.mail(c, row, "Mail domain saved")
}

// checkMail looks at the domain again, and finishes what did not work the first time.
func (h *Handler) checkMail(c *gin.Context) {
	if row, ok := h.brandOf(c); ok {
		h.mail(c, row, "Mail domain checked")
	}
}

func (h *Handler) mail(c *gin.Context, row *nativebrand.Row, message string) {
	if row.Mail.Domain != "" {
		if h.Resend == nil {
			httpx.Fail(c, errNoResend)
			return
		}
		// Not c itself: gin gives it to the next request while the connection may still read it.
		if err := h.askResend(c.Request.Context(), row); errors.Is(err, errMailChanged) {
			httpx.Fail(c, err)
			return
		} else if err != nil {
			slog.ErrorContext(c, "native brands: resend", "domain", row.Mail.Domain, "err", err)
			httpx.Fail(c, errResend)
			return
		}
	}
	if row.Mail.Route(false) != nativebrand.Hold {
		h.release(c)
	}
	httpx.OK(c, gin.H{"mail": viewMail(row.Mail)}, message)
}

// askResend adds the domain if it is not there, has it looked at, and keeps the answer.
func (h *Handler) askResend(ctx context.Context, row *nativebrand.Row) error {
	d, err := (*resendDomain)(nil), errNoSuchDomain
	if row.Mail.ResendID != "" {
		d, err = h.Resend.get(ctx, row.Mail.ResendID)
	}
	if errors.Is(err, errNoSuchDomain) {
		d, err = h.Resend.add(ctx, row.Mail.Domain)
	}
	if err != nil {
		return err
	}
	if d.Status != "verified" {
		// Resend answers this one later; the next check reads it.
		if err := h.Resend.call(ctx, http.MethodPost, "/domains/"+d.ID+"/verify", nil, nil); err != nil {
			slog.WarnContext(ctx, "native brands: resend did not start a check", "domain", row.Mail.Domain, "err", err)
		}
	}
	was := row.Mail.Status
	row.Mail = nativebrand.Mail{Domain: row.Mail.Domain, ResendID: d.ID, Status: "PENDING"}
	switch {
	case d.Status == "verified":
		row.Mail.Status = "ACTIVE"
	case was == "ACTIVE" || was == "BROKEN":
		row.Mail.Status = "BROKEN"
	}
	for _, r := range d.Records {
		row.Mail.Records = append(row.Mail.Records, nativebrand.MailRecord{Name: r.Name, OK: r.Status == "verified", Priority: r.Priority, Type: r.Type, Value: r.Value})
	}
	return h.saveMail(ctx, row, row.Mail.Domain)
}

// saveMail writes only where `was` is still the domain: Resend takes its time to answer, and a
// late answer must not bring back a domain that was changed or taken away meanwhile.
func (h *Handler) saveMail(ctx context.Context, row *nativebrand.Row, was string) error {
	m := row.Mail
	if m.Status == "" {
		m.Status = "PENDING"
	}
	if m.Records == nil {
		m.Records = []nativebrand.MailRecord{}
	}
	row.Mail = m
	res, err := h.DB.Collection(nativebrand.Collection).UpdateOne(ctx, bson.D{{Key: "hostelId", Value: row.HostelID}, {Key: "mail.domain", Value: orNull(was)}}, bson.D{{Key: "$set", Value: bson.D{{Key: "mail.domain", Value: orNull(m.Domain)},
		{Key: "mail.records", Value: m.Records}, {Key: "mail.resendId", Value: orNull(m.ResendID)}, {Key: "mail.status", Value: m.Status}, {Key: "updatedAt", Value: h.now()}}}})
	h.store().Forget()
	if err == nil && res.MatchedCount == 0 {
		return errMailChanged
	}
	return err
}
