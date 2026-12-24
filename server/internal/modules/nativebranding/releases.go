package nativebranding

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/jobs"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// ourApp is HostelPalika's own app beside the clients' slugs. No client can take the name.
const ourApp = "hostelpalika"

// appRelease is one job of the Release button (packages/db/src/models/AppRelease.ts):
// .github/workflows/release-app.yml posts it, whether it worked or not.
type appRelease struct {
	App       string    `bson:"app"`
	Kind      string    `bson:"kind"`    // UPDATE, or BUILD: a new app file
	Channel   string    `bson:"channel"` // TEST or REAL
	Run       int64     `bson:"run"`     // one press of the button, the same for every app
	Commit    string    `bson:"commit"`
	Note      string    `bson:"note"`
	OK        bool      `bson:"ok"`
	Built     bool      `bson:"built"`   // the app file was made, whatever came after
	Runtime   string    `bson:"runtime"` // which builds an update reaches
	URL       string    `bson:"url"`
	CreatedAt time.Time `bson:"createdAt"`
}

// release is where one app stands beside ours.
type release struct {
	At *string `json:"at"`
	// Behind is how many of our releases that reached everybody this app has not had.
	Behind int `json:"behind"`
	// Failed: the last press did not work for this app. URL opens that run.
	Failed bool `json:"failed"`
	// NeedsBuild: the last update is for another build than the phones have, so nobody got it.
	NeedsBuild bool   `json:"needsBuild"`
	Note       string `json:"note"`
	Number     *int64 `json:"number"`
	URL        string `json:"url"`
}

// reportRelease is POST /cron/app-release.
func (h *Handler) reportRelease(c *gin.Context) {
	if !jobs.HasSecret(c, strings.TrimSpace(h.CronSecret)) {
		httpx.Fail(c, httpx.NewError(http.StatusUnauthorized, "UNAUTHORIZED", "Unauthorized", nil))
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	r, one := appRelease{CreatedAt: h.now()}, 1.0
	r.App, _ = f.Str("app", valid.S{Re: slugRe, ReMsg: "Not an app."})
	r.Kind, _ = f.Enum("kind", false, nil, "UPDATE", "BUILD")
	r.Channel, _ = f.Enum("channel", false, nil, "TEST", "REAL")
	run, _ := f.Num("run", valid.N{Int: true, Min: &one})
	r.Run = int64(run)
	r.Commit, _ = f.Str("commit", valid.S{Max: 64})
	r.Note, _ = f.Str("note", valid.S{Opt: true, Trim: true, Max: 500})
	r.OK, _ = f.Bool("ok", false, nil)
	r.Built, _ = f.Bool("built", true, nil)
	r.Runtime, _ = f.Str("runtime", valid.S{Opt: true, Max: 100})
	r.URL, _ = f.Str("url", valid.S{Opt: true, Max: 300})
	if err = f.Err(); err == nil {
		// One row per app and press: running a failed job again replaces its answer.
		_, err = h.DB.Collection("appreleases").UpdateOne(c, bson.D{{Key: "app", Value: r.App}, {Key: "run", Value: r.Run}},
			bson.D{{Key: "$set", Value: r}}, options.UpdateOne().SetUpsert(true))
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"recorded": true}, "Release recorded")
}

// releases is every app's standing, by slug; ours under ourApp.
//
// ponytail: the last 500 jobs are read and counted here, so no index is needed. A client
// whose last good release is older than that reads as never released.
func (h *Handler) releases(ctx context.Context) (map[string]*release, error) {
	cur, err := h.DB.Collection("appreleases").Find(ctx, bson.D{{Key: "channel", Value: "REAL"}}, options.Find().SetSort(bson.D{{Key: "run", Value: -1}}).SetLimit(500))
	if err != nil {
		return nil, err
	}
	var rows []appRelease
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	return standings(rows), nil
}

// standings reads jobs newest first.
func standings(rows []appRelease) map[string]*release {
	// Google takes a new app's first file only by hand, so that job always fails at sending
	// it (docs/MOBILE_RELEASE.md §8.2): it is this app's first release all the same.
	started := map[string]bool{ourApp: true}
	for i := len(rows) - 1; i >= 0; i-- {
		if r := &rows[i]; r.Kind == "BUILD" && (r.OK || r.Built) && !started[r.App] {
			r.OK, started[r.App] = true, true
		}
	}
	out, builds := map[string]*release{}, map[string]string{}
	for i, r := range rows {
		s := out[r.App]
		if s == nil {
			s = &release{Failed: !r.OK, URL: r.URL}
			out[r.App] = s
		}
		if !r.OK {
			continue
		}
		if s.Number == nil {
			at := httpx.ISO(r.CreatedAt)
			s.Number, s.At, s.Note = &rows[i].Run, &at, r.Note
		}
		if r.Kind == "BUILD" && builds[r.App] == "" {
			builds[r.App] = r.Runtime
		}
	}
	for app, s := range out {
		for _, r := range rows {
			if r.App == ourApp && app != ourApp && r.OK && (s.Number == nil || r.Run > *s.Number) {
				s.Behind++
			}
			if r.App == app && s.Number != nil && r.Run == *s.Number {
				s.NeedsBuild = r.Kind == "UPDATE" && builds[app] != "" && r.Runtime != builds[app]
			}
		}
	}
	return out
}
