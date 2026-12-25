package nativebranding

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"golang.org/x/net/publicsuffix"

	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/safefetch"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Cloudflare makes and renews the certificates of clients' own addresses (Cloudflare for
// SaaS, docs/NATIVE_BRANDING.md §6). Its token may change only those addresses.
type Cloudflare struct {
	Zone, Token, URL string
	HTTP             *http.Client
}

// NewCloudflare is nil until both settings are there: names of our own need neither.
func NewCloudflare(zone, token string) *Cloudflare {
	if zone == "" || token == "" {
		return nil
	}
	return &Cloudflare{Zone: zone, Token: token, URL: "https://api.cloudflare.com/client/v4", HTTP: &http.Client{Timeout: 15 * time.Second}}
}

type customHostname struct {
	ID       string   `json:"id"`
	Hostname string   `json:"hostname"`
	Status   string   `json:"status"`
	Errors   []string `json:"verification_errors"`
	SSL      struct {
		Status string `json:"status"`
		Errors []struct {
			Message string `json:"message"`
		} `json:"validation_errors"`
	} `json:"ssl"`
}

func (c *Cloudflare) call(ctx context.Context, method, path string, body, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	if body == nil {
		raw = nil
	}
	req, err := http.NewRequestWithContext(ctx, method, c.URL+"/zones/"+c.Zone+"/custom_hostnames"+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	var answer struct {
		Success bool            `json:"success"`
		Result  json.RawMessage `json:"result"`
		Errors  []struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"errors"`
	}
	if err := json.NewDecoder(res.Body).Decode(&answer); err != nil && res.StatusCode < 300 {
		return err
	}
	if res.StatusCode >= 300 {
		return fmt.Errorf("cloudflare %s: %d %v", method, res.StatusCode, answer.Errors)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(answer.Result, out)
}

func (c *Cloudflare) find(ctx context.Context, host string) (*customHostname, error) {
	var found []customHostname
	if err := c.call(ctx, http.MethodGet, "?hostname="+url.QueryEscape(host), nil, &found); err != nil {
		return nil, err
	}
	for i := range found {
		if found[i].Hostname == host { // the filter also matches parts of a name
			return &found[i], nil
		}
	}
	return nil, nil
}

// add is safe to repeat. "http": the certificate comes by itself once the client's record
// leads to us, so there is one record to ask them for.
func (c *Cloudflare) add(ctx context.Context, host string) (*customHostname, error) {
	found, err := c.find(ctx, host)
	if err != nil || found != nil {
		return found, err
	}
	var made customHostname
	err = c.call(ctx, http.MethodPost, "", gin.H{"hostname": host, "ssl": gin.H{"method": "http", "type": "dv", "settings": gin.H{"min_tls_version": "1.2"}}}, &made)
	return &made, err
}

func (c *Cloudflare) remove(ctx context.Context, host string) error {
	found, err := c.find(ctx, host)
	if err != nil || found == nil {
		return err
	}
	return c.call(ctx, http.MethodDelete, "/"+found.ID, nil, nil)
}

type dnsRecord struct {
	Name  string `json:"name"`
	Type  string `json:"type"`
	Value string `json:"value"`
}

type addressView struct {
	Host    string     `json:"host"`
	Problem *string    `json:"problem"`
	Ready   bool       `json:"ready"`
	Record  *dnsRecord `json:"record"`
	Uploads bool       `json:"uploads"`
}

var (
	hostRe = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,24}$`)
	// The "*" record in Cloudflare opens every name here, so one that sounds like us is no client's.
	reservedHere = map[string]bool{"admin": true, "api": true, "app": true, "assets": true, "blog": true, "cdn": true, "clients": true, "docs": true, "files": true,
		"help": true, "login": true, "mail": true, "next": true, "pay": true, "secure": true, "send": true, "static": true, "status": true, "support": true, "www": true}
	errAddress = httpx.NewError(422, "INVALID_ADDRESS", "Use a full name like portal.wowresidency.com.", nil)
	errOurs    = httpx.NewError(422, "INVALID_ADDRESS", "This name is one of our own.", nil)
	errNoCloud = httpx.NewError(503, "CLOUDFLARE_NOT_CONNECTED", "Cloudflare is not connected yet, so only a name on our own domain works.", nil)
	errCloud   = httpx.NewError(502, "CLOUDFLARE_FAILED", "Cloudflare did not take this address. Try again.", nil)
)

const uploadsRule = "hostelpalika-client-addresses"

// under: a name below somebody's domain, like portal.wow.com.np. A CNAME cannot sit on the
// bare domain, and that is their website and their mailboxes.
func under(host string) bool {
	bare, err := publicsuffix.EffectiveTLDPlusOne(host)
	return err == nil && host != bare && hostRe.MatchString(host)
}

func (h *Handler) domain() string {
	u, _ := url.Parse(h.SiteURL)
	return strings.TrimPrefix(u.Hostname(), "www.")
}

// ours: a name on our own domain, which Cloudflare already has a certificate for.
func (h *Handler) ours(host string) bool { return strings.HasSuffix(host, "."+h.domain()) }

// kept: a name no client can have, because it is ours.
func (h *Handler) kept(host string) bool {
	return h.ours(host) && (reservedHere[strings.TrimSuffix(host, "."+h.domain())] || strings.Count(host, ".") != strings.Count(h.domain(), ".")+1) ||
		host == h.domain() || strings.HasSuffix(host, ".softmato.com")
}

// setAddress is where a client's portal lives; null takes it away.
func (h *Handler) setAddress(c *gin.Context) {
	row, ok := h.brandOf(c)
	if !ok {
		return
	}
	id := row.HostelID
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	host := ""
	if v, present := f.M["host"]; !present || v != nil {
		host, _ = f.Str("host", valid.S{Trim: true, Lower: true, Max: 253})
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	switch {
	case host == "":
	case !under(host):
		err = errAddress
	case h.kept(host):
		err = errOurs
	case !h.ours(host) && h.Cloudflare == nil:
		err = errNoCloud
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if host != row.Web.Host {
		var value any
		if host != "" {
			value = host
		}
		// Ours first: from here on nobody else can be given this name.
		_, err = h.write(c, bson.D{{Key: "hostelId", Value: id}}, bson.D{{Key: "web.host", Value: value}, {Key: "web.status", Value: "PENDING"}})
		if mongo.IsDuplicateKeyError(err) {
			err = httpx.NewError(409, "ADDRESS_TAKEN", "Another client has this address.", nil)
		}
		if err == nil {
			err = h.changed(c, id, "NATIVE_BRAND_ADDRESS_CHANGED", bson.D{{Key: "from", Value: orNull(row.Web.Host)}, {Key: "to", Value: orNull(host)}})
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		if old := row.Web.Host; old != "" && !h.ours(old) && h.Cloudflare != nil {
			if err := h.Cloudflare.remove(c.Request.Context(), old); err != nil {
				// Nobody's address any more, so it opens nothing. It only stays in Cloudflare's list.
				slog.ErrorContext(c, "native brands: old address left in cloudflare", "host", old, "err", err)
			}
		}
	}
	h.address(c, host, "Address saved")
}

// checkAddress looks at the address again, and finishes what did not work the first time.
func (h *Handler) checkAddress(c *gin.Context) {
	if row, ok := h.brandOf(c); ok {
		h.address(c, row.Web.Host, "Address checked")
	}
}

// brandOf is the brand the path names, or the answer that there is none.
func (h *Handler) brandOf(c *gin.Context) (*nativebrand.Row, bool) {
	var row nativebrand.Row
	id, err := httpx.OID(c.Param("hostelId"), "hostel id")
	if err == nil {
		err = h.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "hostelId", Value: id}}).Decode(&row)
	}
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = errNone
	}
	if err != nil {
		httpx.Fail(c, err)
	}
	return &row, err == nil
}

// address connects a saved address (certificate, uploads) and says how far it is.
func (h *Handler) address(c *gin.Context, host, message string) {
	v := addressView{Host: host}
	// Outside calls get the request's context, not c: gin gives c to the next request while a
	// connection may still read it.
	err := h.allowUploads(c.Request.Context())
	if v.Uploads = err == nil && host != ""; err != nil {
		slog.ErrorContext(c, "native brands: upload addresses not updated", "err", err)
	}
	if host == "" {
		httpx.OK(c, gin.H{"address": v}, message)
		return
	}
	waiting := "This name does not open yet. Look at the * record of our domain in Cloudflare."
	if !h.ours(host) { // on our own domain nobody has a record to add
		v.Record, waiting = &dnsRecord{Name: host, Type: "CNAME", Value: "clients." + h.domain()}, "Waiting for the DNS record."
		if h.Cloudflare == nil {
			httpx.Fail(c, errNoCloud)
			return
		}
		at, err := h.Cloudflare.add(c.Request.Context(), host)
		if err != nil {
			slog.ErrorContext(c, "native brands: cloudflare", "host", host, "err", err)
			httpx.Fail(c, errCloud)
			return
		}
		switch {
		case len(at.SSL.Errors) > 0:
			waiting = at.SSL.Errors[0].Message
		case len(at.Errors) > 0:
			waiting = at.Errors[0]
		case at.Status == "active" && at.SSL.Status != "active":
			waiting = "The record works. Waiting for the certificate."
		}
	}
	at, set := bson.D{{Key: "web.host", Value: host}}, bson.D{{Key: "web.failingSince", Value: nil}, {Key: "web.status", Value: "ACTIVE"}}
	if v.Ready = h.opens(c.Request.Context(), host); !v.Ready {
		// One that worked is broken, which people are told (watchAddresses). A new one stays PENDING.
		v.Problem, at, set = &waiting, append(at, bson.E{Key: "web.status", Value: "ACTIVE"}), bson.D{{Key: "web.status", Value: "BROKEN"}}
	}
	if _, err := h.DB.Collection(nativebrand.Collection).UpdateOne(c, at, bson.D{{Key: "$set", Value: set}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	h.store().Forget() // links open there from now on, or no longer
	httpx.OK(c, gin.H{"address": v}, message)
}

// opensNow asks our own API at that address: only the right record, certificate and routing
// together answer it.
func opensNow(ctx context.Context, host string) bool {
	page, err := safefetch.Page(ctx, "https://"+host+"/api/v1/public/site-config", safefetch.Options{})
	return err == nil && strings.Contains(page[:min(len(page), 200)], `"success":true`)
}

func (h *Handler) opens(ctx context.Context, host string) bool {
	if h.Opens != nil {
		return h.Opens(ctx, host)
	}
	return opensNow(ctx, host)
}

// allowUploads lets every client address send files straight to storage, all of them each
// time, so one that failed before is put right by the next.
func (h *Handler) allowUploads(ctx context.Context) error {
	var hosts []string
	err := h.DB.Collection(nativebrand.Collection).Distinct(ctx, "web.host", bson.D{{Key: "web.host", Value: bson.D{{Key: "$type", Value: "string"}}}}).Decode(&hosts)
	if err != nil {
		return err
	}
	for i := range hosts {
		hosts[i] = "https://" + hosts[i]
	}
	return h.R2.SetUploadOrigins(ctx, uploadsRule, hosts)
}
