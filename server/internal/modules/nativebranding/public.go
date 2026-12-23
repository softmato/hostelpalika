// Package nativebranding is the routes of Native Branding (docs/NATIVE_BRANDING.md): what
// anyone may read about a client's brand, and the superadmin's desk for it. The record
// itself, and whether it shows, is platform/nativebrand.
package nativebranding

import (
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
)

type Handler struct {
	DB     *mongo.Database
	Guards *authz.Guards
	Audit  *audit.Log
	R2     *storage.R2
	Now    func() time.Time
}

func (h *Handler) Register(v1 *gin.RouterGroup) {
	v1.GET("/public/brand", h.public)

	super := authz.Use(h.Guards.RequireSuperadmin)
	v1.GET("/platform/native-brands", super, h.list)
	v1.POST("/platform/native-brands", super, h.create)
	v1.GET("/platform/native-brands/:hostelId", super, h.get)
	v1.PATCH("/platform/native-brands/:hostelId", super, h.update)
	v1.POST("/platform/native-brands/:hostelId/switch", super, h.toggle)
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
}

// public is GET /public/brand: the Native Brand at a client's address (?host=) or of an
// installed app (?app=), with whether it shows. No such portal, and one still being set up,
// are both 404. Grace reads as live, because only the owner is told about it. A brand in
// Preview gives strangers its state and nothing else, so its address can still show a login
// page for its testers.
func (h *Handler) public(c *gin.Context) {
	var row *nativebrand.Row
	var err error
	if host := c.Query("host"); host != "" {
		row, err = h.store().ByHost(c, host)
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
		Brand *publicBrand      `json:"brand"`
		State nativebrand.State `json:"state"`
	}
	if out.State = state; state == nativebrand.Grace {
		out.State = nativebrand.Live
	}
	if row.ShowsTo(reader, now) {
		b := row.Brand
		out.Brand = &publicBrand{AndroidURL: orNull(row.Android.StoreURL), Color: orNull(b.Color), Host: orNull(row.Web.Host), IconURL: orNull(b.IconURL), IOSURL: orNull(row.IOS.StoreURL),
			LogoURL: orNull(b.LogoURL), Name: b.Name, ShortName: b.ShortName, SupportEmail: orNull(b.SupportEmail), SupportPhone: orNull(b.SupportPhone)}
		if b.ShortName == "" {
			out.Brand.ShortName = b.Name
		}
	}
	httpx.OK(c, out, "Brand loaded")
}
