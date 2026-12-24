package feedback

import (
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

type contact struct {
	Name  string `bson:"name"`
	Phone string `bson:"phone"`
}

var phoneChars = regexp.MustCompile(`^[+\d\s-]+$`)

// salesLead is POST /public/sales-leads: Contact sales on /native-branding. A hostel that
// asks may have no account, so the row carries who to call, and it waits in the inbox
// platform staff already read. The package they put together is priced here, from today's list.
func (h *Handler) salesLead(c *gin.Context) {
	if row := nativebrand.At(c); row != nil {
		httpx.Fail(c, nativebrand.Refusal(row, time.Now()))
		return
	}
	if err := h.limiter.Check(c, "sales-lead", 5, time.Hour); err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	hostel, _ := f.Str("hostelName", valid.S{Trim: true, Min: 2, MinMsg: "Write your hostel's name.", Max: 120})
	words, _ := f.Str("message", valid.S{Opt: true, Trim: true, Max: 1000})
	name, _ := f.Str("name", valid.S{Trim: true, Min: 2, MinMsg: "Write your name.", Max: 80})
	phone, _ := f.Str("phone", valid.S{Trim: true, Min: 7, Max: 20, Re: phoneChars, ReMsg: "Expected a valid phone number."})
	var parts []string
	var cycle string
	f.Nest("package", true, func(p *valid.Form) {
		cycle, _ = p.Enum("cycle", false, nil, string(plans.Monthly), string(plans.HalfYearly), string(plans.Annual))
		sent, _ := p.Array("parts", false, false)
		var ok bool
		if parts, ok = plans.NativePartsFrom(sent); !ok {
			p.Is.Add("parts", "Not a part of a package.")
		}
	})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	said := []string{"Native Branding for " + hostel}
	if cycle != "" {
		var catalog plans.Catalog
		raw, err := h.Config.Section(c, "plans")
		if err == nil {
			err = platformconfig.Decode(raw, &catalog)
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		said = append(said, catalog.Native.Lead(parts, plans.Cycle(cycle)))
	}
	if words != "" {
		said = append(said, words)
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	_, err = h.db.Collection("feedbacks").InsertOne(c, bson.D{{Key: "contact", Value: contact{name, phone}}, {Key: "kind", Value: "SALES"},
		{Key: "message", Value: strings.Join(said, "\n\n")}, {Key: "page", Value: "/native-branding"}, {Key: "platform", Value: "WEB"}, {Key: "role", Value: "PUBLIC"},
		{Key: "screenshotAssetIds", Value: bson.A{}}, {Key: "status", Value: "NEW"}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}})
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, http.StatusCreated, gin.H{"sent": true}, "Thanks. We will call you.")
}
