package usage

// How an account likes its web portal, and how much it used each sidebar
// (modules/usage/ui-preference.service.ts). `uipreferences` is keyed by the
// user's id, so it needs no index of its own.

import (
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

var sidebarStyles = []string{"compact", "open"}

// sidebarIncrements is the $inc one batch makes to its account's per-sidebar totals.
func sidebarIncrements(events []kept) bson.D {
	var inc bson.D
	for _, style := range sidebarStyles {
		var views, ms int64
		for _, e := range events {
			if e.Kind == "screen" && e.Sidebar == style {
				views++
				ms += e.durationMs
			}
		}
		if views > 0 {
			inc = append(inc, bson.E{Key: "sidebarUsage." + style + ".durationMs", Value: ms},
				bson.E{Key: "sidebarUsage." + style + ".views", Value: views})
		}
	}
	return inc
}

type uiPrefRow struct {
	SidebarIntroSeenAt *time.Time `bson:"sidebarIntroSeenAt"`
	SidebarStyle       string     `bson:"sidebarStyle"`
}

type uiPref struct {
	SidebarIntroSeen bool   `json:"sidebarIntroSeen"`
	SidebarStyle     string `json:"sidebarStyle"`
}

type wrappedUIPref struct {
	Preference uiPref `json:"preference"`
}

func (r uiPrefRow) present() uiPref {
	if r.SidebarStyle == "" {
		r.SidebarStyle = "compact"
	}
	return uiPref{r.SidebarIntroSeenAt != nil, r.SidebarStyle}
}

func (h *Handler) readUIPref(c *gin.Context, id bson.ObjectID) (uiPrefRow, error) {
	var row uiPrefRow
	err := h.db.Collection("uipreferences").FindOne(c, bson.D{{Key: "_id", Value: id}}).Decode(&row)
	if err == mongo.ErrNoDocuments {
		err = nil
	}
	return row, err
}

func (h *Handler) caller(c *gin.Context) (bson.ObjectID, string, error) {
	p, err := h.guards.Require(c)
	if err != nil {
		return bson.ObjectID{}, "", err
	}
	id, err := httpx.OID(p.UserID, "user id")
	return id, string(p.Role), err
}

func (h *Handler) getUIPref(c *gin.Context) {
	id, _, err := h.caller(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	row, err := h.readUIPref(c, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, wrappedUIPref{row.present()}, "Display preferences loaded")
}

// parseUIPref is uiPreferenceUpdateSchema: an empty style means "not sent".
func parseUIPref(body any) (style string, introSeen bool, err error) {
	f := valid.NewForm(body)
	if v, present := f.M["sidebarIntroSeen"]; present {
		if v == true {
			introSeen = true
		} else {
			f.Is.Add("sidebarIntroSeen", "Invalid input: expected true")
		}
	}
	style, _ = f.Enum("sidebarStyle", true, nil, sidebarStyles...)
	return style, introSeen, f.Err()
}

func (h *Handler) patchUIPref(c *gin.Context) {
	id, role, err := h.caller(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	style, introSeen, err := parseUIPref(body)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	before, err := h.readUIPref(c, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	now := time.Now().UTC()
	set := bson.D{{Key: "role", Value: role}, {Key: "updatedAt", Value: now}}
	update := bson.D{}
	if style != "" {
		set = append(set, bson.E{Key: "sidebarStyle", Value: style})
		if style != before.present().SidebarStyle {
			update = append(update, bson.E{Key: "$inc", Value: bson.D{{Key: "sidebarSwitches", Value: 1}}})
		}
	}
	if introSeen && before.SidebarIntroSeenAt == nil {
		set = append(set, bson.E{Key: "sidebarIntroSeenAt", Value: now})
	}
	update = append(update, bson.E{Key: "$set", Value: set},
		bson.E{Key: "$setOnInsert", Value: bson.D{{Key: "createdAt", Value: now}, {Key: "__v", Value: 0}}})
	var after uiPrefRow
	if err := h.db.Collection("uipreferences").FindOneAndUpdate(c, bson.D{{Key: "_id", Value: id}}, update,
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After)).Decode(&after); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, wrappedUIPref{after.present()}, "Display preferences saved")
}

type sidebarStyleUsage struct {
	DurationMs int64  `json:"durationMs"`
	Style      string `json:"style"`
	Users      int64  `json:"users"`
	Views      int64  `json:"views"`
}

type sidebarUsageOut struct {
	Accounts int64               `json:"accounts"`
	Styles   []sidebarStyleUsage `json:"styles"`
	Switches int64               `json:"switches"`
}

// sidebarUsage is GET /platform/sidebar-usage: who is on which sidebar, and how
// much each one is used.
func (h *Handler) sidebarUsage(c *gin.Context) {
	sum := func(field string) bson.D { return bson.D{{Key: "$sum", Value: "$" + field}} }
	cur, err := h.db.Collection("uipreferences").Aggregate(c, mongo.Pipeline{{{Key: "$group", Value: bson.D{
		{Key: "_id", Value: nil},
		{Key: "accounts", Value: bson.D{{Key: "$sum", Value: 1}}},
		{Key: "compactMs", Value: sum("sidebarUsage.compact.durationMs")},
		{Key: "compactViews", Value: sum("sidebarUsage.compact.views")},
		{Key: "openMs", Value: sum("sidebarUsage.open.durationMs")},
		{Key: "openUsers", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$cond", Value: bson.A{
			bson.D{{Key: "$eq", Value: bson.A{"$sidebarStyle", "open"}}}, 1, 0}}}}}},
		{Key: "openViews", Value: sum("sidebarUsage.open.views")},
		{Key: "switches", Value: sum("sidebarSwitches")},
	}}}})
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var rows []struct {
		Accounts     int64 `bson:"accounts"`
		CompactMs    int64 `bson:"compactMs"`
		CompactViews int64 `bson:"compactViews"`
		OpenMs       int64 `bson:"openMs"`
		OpenUsers    int64 `bson:"openUsers"`
		OpenViews    int64 `bson:"openViews"`
		Switches     int64 `bson:"switches"`
	}
	if err := cur.All(c, &rows); err != nil {
		httpx.Fail(c, err)
		return
	}
	out := sidebarUsageOut{Styles: []sidebarStyleUsage{{Style: "compact"}, {Style: "open"}}}
	if len(rows) > 0 {
		r := rows[0]
		out.Accounts, out.Switches = r.Accounts, r.Switches
		out.Styles[0] = sidebarStyleUsage{r.CompactMs, "compact", r.Accounts - r.OpenUsers, r.CompactViews}
		out.Styles[1] = sidebarStyleUsage{r.OpenMs, "open", r.OpenUsers, r.OpenViews}
	}
	httpx.OK(c, out, "Sidebar usage loaded")
}
