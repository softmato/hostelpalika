package hostels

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
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// brandingThemes are the accent themes of packages/shared/src/brand/themes.ts,
// in the same order; the first is the platform green and the default.
var brandingThemes = []string{"palika", "himal", "phewa", "rhodo", "dusk", "midnight"}

// themeID is hostelTheme(id).id: a client's own colour stays, an unknown or missing id is the default.
func themeID(id string) string {
	if nativebrand.IsColor(id) {
		return id
	}
	for _, t := range brandingThemes {
		if t == id {
			return t
		}
	}
	return brandingThemes[0]
}

// brandingRow is HostelSettings.branding, read from the main hostel: branches
// carry their parent's. Kept when the plan lapses, served only while it holds.
type brandingRow struct {
	DisplayName string         `bson:"displayName"`
	LogoAssetID *bson.ObjectID `bson:"logoAssetId"`
	LogoURL     string         `bson:"logoUrl"`
	Theme       string         `bson:"theme"`
}

type brandingView struct {
	DisplayName string  `json:"displayName"`
	LogoAssetID *string `json:"logoAssetId"`
	LogoURL     *string `json:"logoUrl"`
	Theme       string  `json:"theme"`
}

func (b brandingRow) view() brandingView {
	v := brandingView{DisplayName: b.DisplayName, Theme: themeID(b.Theme)}
	if b.LogoAssetID != nil {
		s := b.LogoAssetID.Hex()
		v.LogoAssetID = &s
	}
	if b.LogoURL != "" {
		v.LogoURL = &b.LogoURL
	}
	return v
}

func (a *Admin) storedBranding(ctx context.Context, main bson.ObjectID) (brandingRow, error) {
	var row struct {
		Branding brandingRow `bson:"branding"`
	}
	err := a.DB.Collection("hostelsettings").FindOne(ctx, bson.D{{Key: "hostelId", Value: main}},
		options.FindOne().SetProjection(bson.D{{Key: "branding", Value: 1}})).Decode(&row)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return brandingRow{}, nil
	}
	return row.Branding, err
}

// brandingState is the main hostel, the catalogue's plan name for branding,
// its yearly price as an add-on, and whether the hostel has it.
func (a *Admin) brandingState(ctx context.Context, hostelID bson.ObjectID) (main bson.ObjectID, plan *string, addon *int64, unlocked bool, err error) {
	if main, err = billing.BillingHostelID(ctx, a.DB, hostelID); err != nil {
		return
	}
	catalog, err := a.catalog(ctx)
	if err != nil {
		return
	}
	if name := billing.PlanNameFor(catalog, billing.BrandingService); name != "" {
		plan = &name
	}
	addon = billing.AddonYearlyFor(catalog, billing.BrandingService)
	unlocked, err = billing.ServiceUnlocked(ctx, a.DB, catalog, main, billing.BrandingService, time.Now())
	return
}

// shownBranding is what a hostel's screens, mail and papers carry: its Native Brand while
// that shows (or to one of its testers in Preview), over its Inside Custom Branding while
// the plan has it. shown=false is the platform's own look. A zero reader is a stranger.
func (a *Admin) shownBranding(ctx context.Context, hostelID, reader bson.ObjectID) (main bson.ObjectID, row brandingRow, shown bool, err error) {
	main, _, _, unlocked, err := a.brandingState(ctx, hostelID)
	if err != nil {
		return
	}
	native, err := nativebrand.For(a.DB).ByHostel(ctx, main)
	if err != nil {
		return
	}
	over := native.ShowsTo(reader, time.Now())
	if !unlocked && !over {
		return
	}
	if row, err = a.storedBranding(ctx, main); err != nil {
		return
	}
	if over {
		b := native.Brand
		if b.Name != "" {
			row.DisplayName = b.Name
		}
		if b.Color != "" {
			row.Theme = b.Color
		}
		if b.LogoURL != "" {
			row.LogoAssetID, row.LogoURL = b.LogoAssetID, b.LogoURL
		}
	}
	return main, row, true, nil
}

// brandingGet is GET /hostel-admin/branding (getBrandingSettings).
func (a *Admin) brandingGet(c *gin.Context) {
	hostelID, err := AdminHostel(authz.From(c), c.Query("hostelId"))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, plan, addon, unlocked, err := a.brandingState(c, hostelID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	row, err := a.storedBranding(c, main)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, struct {
		AddonYearly  *int64       `json:"addonYearly"`
		Branding     brandingView `json:"branding"`
		RequiredPlan *string      `json:"requiredPlan"`
		Unlocked     bool         `json:"unlocked"`
	}{addon, row.view(), plan, unlocked}, "Branding loaded")
}

// brandingPut is PUT /hostel-admin/branding (saveBranding): refused below the
// plan that includes branding, and the logo must be an image in the public
// bucket that this owner uploaded or that belongs to this hostel. Its URL is
// resolved here, never taken from the request.
func (a *Admin) brandingPut(c *gin.Context) {
	p := authz.From(c)
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	name, _ := f.Str("displayName", valid.S{Trim: true, Max: 40})
	requested, _ := f.Str("hostelId", valid.S{Opt: true, Re: hexID, ReSrc: `/^[a-f\d]{24}$/i`})
	var logoID string
	if v, present := f.M["logoAssetId"]; !present || v != nil {
		logoID, _ = f.Str("logoAssetId", valid.S{Re: hexID, ReSrc: `/^[a-f\d]{24}$/i`})
	}
	// Left out by older clients: the saved theme is kept.
	theme, _ := f.Enum("theme", true, nil, brandingThemes...)
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	hostelID, err := AdminHostel(p, requested)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, plan, addon, unlocked, err := a.brandingState(c, hostelID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if !unlocked {
		which := "a higher plan"
		if plan != nil {
			which = *plan
		}
		if addon != nil {
			which += ", or as an add-on to your plan"
		}
		httpx.Fail(c, httpx.NewError(403, "PLAN_FEATURE_LOCKED", "Inside Custom Branding comes with "+which+".", nil))
		return
	}
	if theme == "" {
		stored, err := a.storedBranding(c, main)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		theme = themeID(stored.Theme)
	}
	row := brandingRow{DisplayName: name, Theme: theme}
	if logoID != "" {
		if row, err = a.brandingLogo(c, row, logoID, actor, hostelID); err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	_, err = a.DB.Collection("hostelsettings").UpdateOne(c, bson.D{{Key: "hostelId", Value: main}}, bson.D{
		{Key: "$set", Value: bson.D{{Key: "branding", Value: bson.D{{Key: "displayName", Value: row.DisplayName}, {Key: "logoAssetId", Value: row.LogoAssetID}, {Key: "logoUrl", Value: row.LogoURL}, {Key: "theme", Value: row.Theme}}},
			{Key: "updatedBy", Value: actor}, {Key: "updatedAt", Value: now}}},
		{Key: "$setOnInsert", Value: bson.D{{Key: "hostelId", Value: main}, {Key: "createdBy", Value: actor}, {Key: "createdAt", Value: now}, {Key: "__v", Value: 0}}},
	}, options.UpdateOne().SetUpsert(true))
	if err == nil {
		err = a.Audit.Write(c, audit.Entry{Action: "HOSTEL_BRANDING_UPDATED", ActorID: actor, EntityID: main.Hex(), EntityType: "Hostel", HostelID: main,
			Metadata: bson.D{{Key: "logo", Value: row.LogoURL != ""}, {Key: "name", Value: row.DisplayName}, {Key: "theme", Value: row.Theme}}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, struct {
		Branding brandingView `json:"branding"`
		Unlocked bool         `json:"unlocked"`
	}{row.view(), true}, "Branding saved")
}

func (a *Admin) brandingLogo(ctx context.Context, row brandingRow, logoID string, actor, hostelID bson.ObjectID) (brandingRow, error) {
	bad := httpx.NewError(422, "INVALID_LOGO", "Upload the logo as an image first.", nil)
	id, err := bson.ObjectIDFromHex(logoID)
	if err != nil {
		return row, bad
	}
	var asset struct {
		Bucket   string         `bson:"bucket"`
		Key      string         `bson:"key"`
		MimeType string         `bson:"mimeType"`
		OwnerID  *bson.ObjectID `bson:"ownerId"`
		HostelID *bson.ObjectID `bson:"hostelId"`
	}
	err = a.DB.Collection("fileassets").FindOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}}).Decode(&asset)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return row, bad
	}
	if err != nil {
		return row, err
	}
	public, err := a.R2.PublicBucket()
	if err != nil {
		return row, err
	}
	mine := (asset.OwnerID != nil && *asset.OwnerID == actor) || (asset.HostelID != nil && *asset.HostelID == hostelID)
	if !mine || asset.Bucket != public || !strings.HasPrefix(asset.MimeType, "image/") {
		return row, bad
	}
	if row.LogoURL, err = a.R2.PublicURL(asset.Key); err != nil {
		return row, err
	}
	row.LogoAssetID = &id
	return row, nil
}

// brandingRead is GET /account/branding (brandingForReader): the name, logo and
// theme a signed-in reader's screens show in place of the platform's, or null — when
// nothing is set, or the plan no longer includes it. The reader's hostel is
// their active one.
func (a *Admin) brandingRead(c *gin.Context) {
	p, err := a.Guards.Require(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	type shown struct {
		LogoURL *string `json:"logoUrl"`
		Name    *string `json:"name"`
		Theme   string  `json:"theme"`
	}
	var out *shown
	if len(p.HostelIDs) > 0 {
		if hostelID, err := bson.ObjectIDFromHex(p.HostelIDs[0]); err == nil {
			reader, _ := bson.ObjectIDFromHex(p.UserID)
			_, row, on, err := a.shownBranding(c, hostelID, reader)
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			theme := themeID(row.Theme)
			if on && (row.DisplayName != "" || row.LogoURL != "" || theme != brandingThemes[0]) {
				out = &shown{Theme: theme}
				if row.LogoURL != "" {
					out.LogoURL = &row.LogoURL
				}
				if row.DisplayName != "" {
					out.Name = &row.DisplayName
				}
			}
		}
	}
	httpx.OK(c, struct {
		Branding *shown `json:"branding"`
	}{out}, "Branding loaded")
}

// BrandingFor is brandingForHostel for the mail sender: the hostel's shown
// branding, or nil (none set, plan without it, or a read that failed — a mail
// is never held back for its letterhead).
func (a *Admin) BrandingFor(ctx context.Context, hostelID string) *email.Brand {
	id, err := bson.ObjectIDFromHex(hostelID)
	if err != nil {
		return nil
	}
	_, row, on, err := a.shownBranding(ctx, id, bson.ObjectID{})
	if err != nil || !on || (row.DisplayName == "" && row.LogoURL == "") {
		return nil
	}
	return &email.Brand{LogoURL: row.LogoURL, Name: row.DisplayName}
}
