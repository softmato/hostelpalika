// Package nativebranding is the routes of Native Branding (docs/NATIVE_BRANDING.md): what
// anyone may read about a client's brand, and the superadmin's desk for it. The record
// itself, and whether it shows, is platform/nativebrand.
package nativebranding

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/hostels"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/background"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/ratelimit"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

type Handler struct {
	DB     *mongo.Database
	Guards *authz.Guards
	Audit  *audit.Log
	R2     *storage.R2
	// Agreements writes and keeps the signed agreement.
	Agreements *hostels.Admin
	// Billing raises this client's bills and reads the list price.
	Billing *billing.Service
	// Cloudflare is nil until it is connected.
	Cloudflare *Cloudflare
	// Resend is nil until its full-access key is there.
	Resend  *Resend
	SiteURL string
	// Mail, Notify and BG tell people about a broken mail domain and send what waited.
	Mail   *email.Sender
	Notify *notifications.Service
	BG     *background.Runner
	// CronSecret is what the Release button's jobs report with.
	CronSecret string
	// Limiter and Secret are for the pictures of a package still being built (pictures.go).
	Limiter *ratelimit.Limiter
	Secret  string
	// Opens says whether an address answers as ours; nil asks it over the internet.
	Opens func(ctx context.Context, host string) bool
	Now   func() time.Time
}

func (h *Handler) Register(v1 *gin.RouterGroup) {
	v1.GET("/public/brand", h.public)
	v1.POST("/cron/app-release", h.reportRelease)
	v1.GET("/public/native-names/:name", h.nameFree)
	v1.POST("/public/native-pictures", h.addPicture)
	v1.DELETE("/public/native-pictures/:id", h.removePicture)

	super := authz.Use(h.Guards.RequireSuperadmin)
	v1.GET("/platform/native-brands", super, h.list)
	v1.POST("/platform/native-brands", super, h.create)
	v1.GET("/platform/native-brands/:hostelId", super, h.get)
	v1.PATCH("/platform/native-brands/:hostelId", super, h.update)
	v1.POST("/platform/native-brands/:hostelId/accept", super, h.accept)
	v1.POST("/platform/native-brands/:hostelId/switch", super, h.toggle)
	v1.PUT("/platform/native-brands/:hostelId/address", super, h.setAddress)
	v1.POST("/platform/native-brands/:hostelId/address/check", super, h.checkAddress)
	v1.PUT("/platform/native-brands/:hostelId/mail", super, h.setMail)
	v1.POST("/platform/native-brands/:hostelId/mail/check", super, h.checkMail)
	v1.POST("/platform/native-brands/:hostelId/bills", super, h.bill)
	v1.POST("/platform/native-brands/:hostelId/go-live", super, h.goLive)
	v1.POST("/platform/native-brands/:hostelId/preview", super, h.preview)
	v1.POST("/platform/native-brands/:hostelId/updates", super, h.sendUpdate)
	v1.POST("/platform/native-brands/:hostelId/testers", super, h.setTester)
	v1.DELETE("/platform/native-brands/:hostelId/testers/:userId", super, h.setTester)
	v1.GET("/platform/native-brands/:hostelId/agreement", super, h.Agreements.NativeAgreement)

	own := v1.Group("/hostel-admin/native-branding", authz.Use(h.Guards.RequireHostelAdmin), h.owned)
	own.GET("", h.mineOwned)
	own.PATCH("", h.updateOwn)
	own.POST("/request", h.ask)
	own.POST("/change", h.decide)
	own.POST("/testers", h.setTester)
	own.DELETE("/testers/:userId", h.setTester)
	own.POST("/approve", h.approve)
	own.POST("/problem", h.problem)
	own.POST("/address/check", h.checkAddress)
	own.POST("/mail/check", h.checkMail)
	own.GET("/agreement", h.Agreements.NativeAgreement)
	own.POST("/agreement", h.Agreements.SignNativeAgreement, h.signed)
}

func (h *Handler) store() *nativebrand.Store { return nativebrand.For(h.DB) }

func (h *Handler) now() time.Time { return h.Now().UTC().Truncate(time.Millisecond) }

func orNull(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

type publicBrand struct {
	AndroidURL   *string `json:"androidUrl"`
	Color        *string `json:"color"`
	Host         *string `json:"host"`
	IconURL      *string `json:"iconUrl"`
	IOSURL       *string `json:"iosUrl"`
	LogoURL      *string `json:"logoUrl"`
	Name         string  `json:"name"`
	ShortName    string  `json:"shortName"`
	SupportEmail *string `json:"supportEmail"`
	SupportPhone *string `json:"supportPhone"`
	// Said only when it is false: their package has no phone web app, so nothing offers one.
	WebApp *bool `json:"webApp,omitempty"`
}

type androidApp struct {
	Certificates []string `json:"certificates"`
	Package      string   `json:"package"`
}

// public is GET /public/brand: the Native Brand at a client's address (?host=) or of an
// installed app (?app=), with whether it shows. No such portal, and one still being set up,
// are both 404. Grace reads as live, because only the owner is told about it. A brand in
// Preview gives strangers its state and nothing else, so its address can still show a login
// page for its testers. The address that works is said in every state: their app has to follow
// it there also while the brand is off.
//
// ?link= is a link to our site made before its hostel had an address of its own, and ?mine= is
// the client the person asking belongs to (G3): both name only a brand that shows.
func (h *Handler) public(c *gin.Context) {
	var row *nativebrand.Row
	var err error
	if host := c.Query("host"); host != "" {
		row, err = h.store().ByHost(c, host)
	} else if link := c.Query("link"); link != "" {
		row, err = h.ofLink(c, link)
	} else if c.Query("mine") != "" {
		h.mine(c)
		return
	} else {
		row, err = h.store().ByApp(c, c.Query("app"))
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	now := h.Now()
	state := row.Status(now).State
	if state == nativebrand.Setup {
		httpx.Fail(c, httpx.NewError(404, "BRAND_NOT_FOUND", "No hostel portal at this address.", nil))
		return
	}
	var reader bson.ObjectID
	if state == nativebrand.Preview { // the only answer that depends on who asks
		c.Header("Cache-Control", "private, no-store")
		if p, err := h.Guards.Load(c); err == nil && p != nil {
			reader, _ = bson.ObjectIDFromHex(p.UserID)
		}
	} else {
		c.Header("Cache-Control", "public, max-age=30")
	}
	var out struct {
		// For Android to check who opens this address's links (`/.well-known/assetlinks.json`).
		// Said in Preview too: it asks as a stranger, and testers' links have to open their app.
		App   *androidApp       `json:"androidApp,omitempty"`
		Brand *publicBrand      `json:"brand"`
		Host  string            `json:"host,omitempty"`
		State nativebrand.State `json:"state"`
	}
	if row.Opens() {
		out.Host = row.Web.Host
	}
	if a := row.Android; a.Package != "" && len(a.Certificates) > 0 {
		out.App = &androidApp{a.Certificates, a.Package}
	}
	if out.State = state; state == nativebrand.Grace {
		out.State = nativebrand.Live
	}
	if row.ShowsTo(reader, now) {
		out.Brand = publicOf(row)
	}
	httpx.OK(c, out, "Brand loaded")
}

func publicOf(row *nativebrand.Row) *publicBrand {
	b := row.Brand
	out := &publicBrand{AndroidURL: orNull(row.Android.StoreURL), Color: orNull(b.Color), IconURL: orNull(b.IconURL), IOSURL: orNull(row.IOS.StoreURL),
		LogoURL: orNull(b.LogoURL), Name: b.Name, ShortName: b.ShortName, SupportEmail: orNull(b.SupportEmail), SupportPhone: orNull(b.SupportPhone)}
	if b.ShortName == "" {
		out.ShortName = b.Name
	}
	if !row.Has(plans.NativeAndroid) {
		out.AndroidURL = nil
	}
	if !row.Has(plans.NativeWebApp) {
		out.WebApp = new(bool)
	}
	if row.Opens() { // also where an app from before the answer's own `host` reads it
		out.Host = &row.Web.Host
	}
	return out
}

// oldLinks is where each kind of link keeps what it carries. Longest first.
//
// ponytail: an activation code is not here. It is eight letters, and this route must not say
// which ones exist; the page on our site still takes it.
var oldLinks = []struct{ prefix, collection, field string }{
	{"/join/apply/", "admissionformlinks", "token"},
	{"/join/", "residentjoinlinks", "token"},
	{"/pay/", "paymentintents", "reference"},
	{"/cook-invite/", "cookaccounts", "invitationToken"},
	{"/guardian-invite/", "guardianaccesses", "invitationToken"},
}

// ofLink is the client whose hostel a link of ours is about, while the brand shows and its
// address works; else nil.
func (h *Handler) ofLink(ctx context.Context, link string) (*nativebrand.Row, error) {
	rows, err := h.store().All(ctx)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	for _, l := range oldLinks {
		token, ok := strings.CutPrefix(link, l.prefix)
		if !ok || token == "" {
			continue
		}
		var of struct {
			HostelID bson.ObjectID `bson:"hostelId"`
		}
		err := h.DB.Collection(l.collection).FindOne(ctx, bson.D{{Key: l.field, Value: token}}, options.FindOne().SetProjection(bson.D{{Key: "hostelId", Value: 1}})).Decode(&of)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		return h.withAddress(ctx, of.HostelID.Hex())
	}
	return nil, nil
}

func (h *Handler) withAddress(ctx context.Context, hostelID string) (*nativebrand.Row, error) {
	row, err := h.store().Client(ctx, hostelID)
	if err != nil || row == nil || !row.Opens() {
		return nil, err
	}
	return row, nil
}

// testing is the brand in Preview whose tester this is, once its address works.
func (h *Handler) testing(ctx context.Context, p *authz.Principal) (*nativebrand.Row, error) {
	id, _ := bson.ObjectIDFromHex(p.UserID)
	rows, err := h.store().All(ctx)
	for _, row := range rows {
		if row.Status(h.Now()).State != nativebrand.Preview || !row.ShowsTo(id, h.Now()) || !row.Opens() {
			continue
		}
		// A tester of ours from no hostel of theirs could not sign in there.
		if _, no := h.store().Here(nativebrand.With(ctx, row), p.HostelIDs); no == nil {
			return row, nil
		}
	}
	return nil, err
}

// mine answers whoever asks with their own hostel's brand, to offer them its address. Never
// 404: nearly everybody has none. On the client's own address there is nothing to offer.
func (h *Handler) mine(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	out := struct {
		Brand *publicBrand      `json:"brand"`
		Host  string            `json:"host,omitempty"`
		State nativebrand.State `json:"state"`
	}{State: nativebrand.Off}
	p, err := h.Guards.Load(c)
	if err == nil && p != nil && p.Support == nil && nativebrand.At(c) == nil {
		for _, id := range p.HostelIDs {
			row, err := h.withAddress(c, id)
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			if row != nil {
				out.Brand, out.Host, out.State = publicOf(row), row.Web.Host, nativebrand.Live
				break
			}
		}
		if out.Brand == nil {
			row, err := h.testing(c, p)
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			if row != nil {
				out.Brand, out.Host, out.State = publicOf(row), row.Web.Host, nativebrand.Preview
			}
		}
	}
	httpx.OK(c, out, "Brand loaded")
}
