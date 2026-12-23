package hostels

import (
	"context"
	"log/slog"
	"strings"
	"sync"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/images"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
)

// logoCache keeps each logo, already a small PNG, per asset id: a logo is
// replaced by uploading a new asset, so an id's bytes never change.
var logoCache sync.Map // asset id hex → []byte

// Letterhead is pdf.LetterheadFor (owner, 2026-12-18): the hostel at the top of
// its documents. Either branding on: its display name, logo and theme. Off, or
// any read failing: its own name and initials in the platform green. A branch
// prints its own name and address under its parent's branding.
func (a *Admin) Letterhead(ctx context.Context, hostelID bson.ObjectID) *pdf.Letterhead {
	var h struct {
		Name     string `bson:"name"`
		Branch   string `bson:"branchLabel"`
		Location struct {
			Address string `bson:"address"`
			Area    string `bson:"area"`
			City    string `bson:"city"`
		} `bson:"location"`
		Contact struct {
			Phone     string `bson:"phone"`
			Alternate string `bson:"alternatePhone"`
		} `bson:"contact"`
	}
	if err := a.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostelID}},
		options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}, {Key: "branchLabel", Value: 1}, {Key: "location", Value: 1}, {Key: "contact", Value: 1}})).Decode(&h); err != nil {
		slog.WarnContext(ctx, "letterhead: hostel", "err", err)
		return nil
	}
	place := []string{}
	for _, p := range []string{h.Branch, h.Location.Address, h.Location.Area, h.Location.City} {
		p = strings.TrimSpace(p)
		if p != "" && !containsFold(place, p) {
			place = append(place, p)
		}
	}
	phones := []string{}
	for _, p := range []string{h.Contact.Phone, h.Contact.Alternate} {
		if p = strings.TrimSpace(p); p != "" {
			phones = append(phones, p)
		}
	}
	lines := []string{strings.Join(place, " · "), strings.Join(phones, " · ")}

	name, theme, branded := h.Name, "", false
	var logo []byte
	if main, row, on, err := a.shownBranding(ctx, hostelID, bson.ObjectID{}); err == nil && on {
		theme, branded = row.Theme, true
		if row.DisplayName != "" && main != hostelID {
			lines[0] = strings.TrimSpace(h.Name + " · " + lines[0])
		}
		if row.DisplayName != "" {
			name = row.DisplayName
		}
		if row.LogoAssetID != nil {
			logo = a.logoPNG(ctx, *row.LogoAssetID)
		}
	}
	if name == "" {
		name = "Hostel"
	}
	head := pdf.NewLetterhead(name, themeID(theme), lines, logo, branded)
	head.Site = nativebrand.For(a.DB).SiteOf(ctx, hostelID, "")
	return head
}

func containsFold(list []string, s string) bool {
	for _, v := range list {
		if strings.EqualFold(v, s) || strings.Contains(strings.ToLower(v), strings.ToLower(s)) {
			return true
		}
	}
	return false
}

func (a *Admin) logoPNG(ctx context.Context, id bson.ObjectID) []byte {
	if v, ok := logoCache.Load(id.Hex()); ok {
		return v.([]byte)
	}
	if a.R2 == nil {
		return nil
	}
	var asset struct {
		Bucket string `bson:"bucket"`
		Key    string `bson:"key"`
	}
	if err := a.DB.Collection("fileassets").FindOne(ctx, bson.D{{Key: "_id", Value: id}}).Decode(&asset); err != nil {
		return nil
	}
	raw := a.R2.ReadStoredObject(ctx, asset.Bucket, asset.Key)
	if len(raw) == 0 {
		return nil
	}
	png, err := images.LogoPNG(raw, 360)
	if err != nil {
		slog.WarnContext(ctx, "letterhead: logo", "err", err)
		return nil
	}
	logoCache.Store(id.Hex(), png)
	return png
}
