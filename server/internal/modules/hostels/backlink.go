package hostels

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/safefetch"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// socialHosts refuse a robot's visit, so a link there is taken on the owner's
// word. Kept in step with SOCIAL_HOSTS in hostel-backlink.service.ts.
var socialHosts = []string{"facebook.com", "fb.com", "instagram.com", "tiktok.com", "x.com", "twitter.com", "linkedin.com", "youtube.com", "google.com", "g.page"}

// backlinkRow is HostelSettings.backlink: a page of the hostel's own that
// links to its HostelPalika page. Per hostel, since each branch has its own page.
type backlinkRow struct {
	CheckedAt *time.Time `bson:"checkedAt"`
	Status    *string    `bson:"status"`
	URL       string     `bson:"url"`
}

type backlinkView struct {
	CheckedAt *string `json:"checkedAt"`
	Status    *string `json:"status"`
	URL       string  `json:"url"`
}

func (b backlinkRow) view() backlinkView {
	v := backlinkView{Status: b.Status, URL: b.URL}
	if b.CheckedAt != nil {
		s := b.CheckedAt.UTC().Format("2006-01-02T15:04:05.000Z")
		v.CheckedAt = &s
	}
	return v
}

// notLiveReason says why the public page 404s, or nil when it is live: the
// filter of the public hostel read (PUBLISHED + VERIFIED, not deleted). TS twin:
// `notLiveReason` in hostel-backlink.service.ts.
func notLiveReason(found, deleted bool, status, verification string) *string {
	reason := ""
	switch {
	case !found || deleted:
		reason = "Your hostel is archived."
	case status == "DRAFT":
		reason = "Your listing is still a draft. Finish the profile and KYC, then send it for approval."
	case status == "PENDING_APPROVAL":
		reason = "Your listing is waiting for approval."
	case status == "APPROVED":
		reason = "Your listing is approved but not published yet."
	case status == "REJECTED":
		reason = "Your listing was not approved. Fix what was asked and send it again."
	case status == "SUSPENDED":
		reason = "Your listing is suspended."
	case verification != "VERIFIED":
		reason = "Your KYC is not verified yet."
	default:
		return nil
	}
	return &reason
}

type backlinkPageInfo struct {
	URL     string
	NotLive *string
}

func (a *Admin) backlinkPage(ctx context.Context, hostelID bson.ObjectID) (backlinkPageInfo, error) {
	var h struct {
		Slug         string `bson:"slug"`
		Status       string `bson:"status"`
		Verification string `bson:"verificationStatus"`
		IsDeleted    bool   `bson:"isDeleted"`
	}
	err := a.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostelID}},
		options.FindOne().SetProjection(bson.D{{Key: "slug", Value: 1}, {Key: "status", Value: 1}, {Key: "verificationStatus", Value: 1}, {Key: "isDeleted", Value: 1}})).Decode(&h)
	found := err == nil
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return backlinkPageInfo{}, err
	}
	return backlinkPageInfo{email.PlatformSiteURL + "/hostels/" + h.Slug, notLiveReason(found, h.IsDeleted, h.Status, h.Verification)}, nil
}

type backlinkResult struct {
	Backlink backlinkView `json:"backlink"`
	NotLive  *string      `json:"notLive"`
	PageURL  string       `json:"pageUrl"`
}

// backlinkGet is GET /hostel-admin/backlink (getBacklink).
func (a *Admin) backlinkGet(c *gin.Context) {
	hostelID, err := AdminHostel(authz.From(c), c.Query("hostelId"))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var row struct {
		Backlink backlinkRow `bson:"backlink"`
	}
	err = a.DB.Collection("hostelsettings").FindOne(c, bson.D{{Key: "hostelId", Value: hostelID}},
		options.FindOne().SetProjection(bson.D{{Key: "backlink", Value: 1}})).Decode(&row)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		httpx.Fail(c, err)
		return
	}
	page, err := a.backlinkPage(c, hostelID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, backlinkResult{row.Backlink.view(), page.NotLive, page.URL}, "Link loaded")
}

// checkBacklink is what a link on raw amounts to: a social page is taken on
// trust; a website must carry a link to the platform.
func checkBacklink(ctx context.Context, u *url.URL) string {
	host := strings.ToLower(u.Hostname())
	for _, d := range socialHosts {
		if host == d || strings.HasSuffix(host, "."+d) {
			return "SELF_REPORTED"
		}
	}
	html, err := safefetch.Page(ctx, u.String(), safefetch.Options{})
	if err != nil {
		return "UNREACHABLE"
	}
	if strings.Contains(strings.ToLower(html), "hostelpalika.com") {
		return "VERIFIED"
	}
	return "NOT_FOUND"
}

// backlinkPut is PUT /hostel-admin/backlink (saveBacklink): saves the linking
// page and checks it now. An empty url clears it.
func (a *Admin) backlinkPut(c *gin.Context) {
	p := authz.From(c)
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	requested, _ := f.Str("hostelId", valid.S{Opt: true, Re: hexID, ReSrc: `/^[a-f\d]{24}$/i`})
	raw, _ := f.Str("url", valid.S{Trim: true, Max: 500})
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
	row := backlinkRow{}
	if raw != "" {
		u, perr := url.Parse(raw)
		if perr != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			httpx.Fail(c, httpx.NewError(422, "INVALID_URL", "Paste the full link, starting with https://", nil))
			return
		}
		status := checkBacklink(c, u)
		at := time.Now().UTC().Truncate(time.Millisecond)
		row = backlinkRow{CheckedAt: &at, Status: &status, URL: raw}
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	_, err = a.DB.Collection("hostelsettings").UpdateOne(c, bson.D{{Key: "hostelId", Value: hostelID}}, bson.D{
		{Key: "$set", Value: bson.D{{Key: "backlink", Value: bson.D{{Key: "checkedAt", Value: row.CheckedAt}, {Key: "status", Value: row.Status}, {Key: "url", Value: row.URL}}},
			{Key: "updatedBy", Value: actor}, {Key: "updatedAt", Value: now}}},
		{Key: "$setOnInsert", Value: bson.D{{Key: "hostelId", Value: hostelID}, {Key: "createdBy", Value: actor}, {Key: "createdAt", Value: now}, {Key: "__v", Value: 0}}},
	}, options.UpdateOne().SetUpsert(true))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	page, err := a.backlinkPage(c, hostelID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, backlinkResult{row.view(), page.NotLive, page.URL}, "Link checked")
}

// recheckBatch is how many links one run fetches: 30 × the 8 s cap fits the
// job's deadline, and daily runs re-check each link about weekly.
const recheckBatch = 30

// RecheckResult is what the backlink-recheck job reports.
type RecheckResult struct {
	Checked int `json:"checked"`
	Found   int `json:"found"`
	Lost    int `json:"lost"`
}

// RecheckBacklinks is recheckBacklinks (the backlink-recheck job): links last
// checked over a week ago are fetched again, oldest first. A link that is gone
// shows as not done again, so the dashboard card comes back. Social pages are
// never fetched, so they are skipped.
func RecheckBacklinks(ctx context.Context, db *mongo.Database, now time.Time) (RecheckResult, error) {
	var out RecheckResult
	cur, err := db.Collection("hostelsettings").Find(ctx, bson.D{
		{Key: "backlink.checkedAt", Value: bson.D{{Key: "$lt", Value: now.Add(-7 * 24 * time.Hour)}}},
		{Key: "backlink.status", Value: bson.D{{Key: "$in", Value: bson.A{"NOT_FOUND", "UNREACHABLE", "VERIFIED"}}}},
		{Key: "backlink.url", Value: bson.D{{Key: "$nin", Value: bson.A{"", nil}}}},
	}, options.Find().SetProjection(bson.D{{Key: "backlink", Value: 1}}).SetSort(bson.D{{Key: "backlink.checkedAt", Value: 1}}).SetLimit(recheckBatch))
	if err != nil {
		return out, err
	}
	var rows []struct {
		ID       bson.ObjectID `bson:"_id"`
		Backlink backlinkRow   `bson:"backlink"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return out, err
	}
	for _, row := range rows {
		u, err := url.Parse(row.Backlink.URL)
		if err != nil {
			continue
		}
		was := ""
		if row.Backlink.Status != nil {
			was = *row.Backlink.Status
		}
		status := checkBacklink(ctx, u)
		out.Checked++
		if was == "VERIFIED" && status != "VERIFIED" {
			out.Lost++
		}
		if was != "VERIFIED" && status == "VERIFIED" {
			out.Found++
		}
		at := time.Now().UTC().Truncate(time.Millisecond)
		if _, err := db.Collection("hostelsettings").UpdateOne(ctx, bson.D{{Key: "_id", Value: row.ID}},
			bson.D{{Key: "$set", Value: bson.D{{Key: "backlink.checkedAt", Value: at}, {Key: "backlink.status", Value: status}}}}); err != nil {
			return out, err
		}
	}
	return out, nil
}
