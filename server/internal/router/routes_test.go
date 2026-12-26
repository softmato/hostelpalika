package router

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
)

var (
	exportedMethod = regexp.MustCompile(`export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b`)
	exportList     = regexp.MustCompile(`export\s*\{([^}]*)\}`)
	exportDestruct = regexp.MustCompile(`export\s+const\s*\{([^}]*)\}\s*=`)
	listedMethod   = regexp.MustCompile(`(?:^|[\s,])(?:\w+\s+as\s+)?(GET|POST|PUT|PATCH|DELETE)\s*(?:,|$)`)
	ginParam       = regexp.MustCompile(`:[^/]+`)
)

// tsRoutes reads "METHOD /api/v1/path" from every route.ts, with every path
// param written as ":" so a renamed param is not a mismatch.
func tsRoutes(t *testing.T, root string) map[string]bool {
	t.Helper()
	out := map[string]bool{}
	err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Name() != "route.ts" {
			return err
		}
		src, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, filepath.Dir(p))
		if err != nil {
			return err
		}
		path := "/api/v1"
		for _, s := range strings.Split(filepath.ToSlash(rel), "/") {
			switch {
			case s == ".":
			case strings.HasPrefix(s, "[..."):
				path += "/*"
			case strings.HasPrefix(s, "["):
				path += "/:"
			default:
				path += "/" + s
			}
		}
		for _, m := range exportedMethod.FindAllSubmatch(src, -1) {
			out[string(m[1])+" "+path] = true
		}
		for _, list := range append(exportList.FindAllSubmatch(src, -1), exportDestruct.FindAllSubmatch(src, -1)...) {
			for _, m := range listedMethod.FindAllSubmatch(list[1], -1) {
				out[string(m[1])+" "+path] = true
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// goRoutes is every route the engine really serves, normalised like tsRoutes.
func goRoutes(r *gin.Engine) map[string]bool {
	out := map[string]bool{}
	for _, rt := range r.Routes() {
		path := ginParam.ReplaceAllString(rt.Path, ":")
		if i := strings.IndexByte(path, '*'); i >= 0 {
			path = path[:i] + "*"
		}
		out[rt.Method+" "+path] = true
	}
	return out
}

// TestRoutesMatchWeb is the "same paths as the web" check: a Go route with no
// route.ts behind it fails, so a typo in a path cannot ship. Routes Go has not
// ported yet are reported, not failed, until cut-over; set ROUTES_COMPLETE=1 to
// make them fail (the Phase 10 gate). Skipped once apps/web loses its routes.
func TestRoutesMatchWeb(t *testing.T) {
	root := "../../../apps/web/src/app/api/v1"
	if _, err := os.Stat(root); err != nil {
		t.Skip("no TS routes to compare with")
	}
	cfg, _, err := config.Parse(func(k string) (string, bool) { v, ok := contractEnv[k]; return v, ok })
	if err != nil {
		t.Fatal(err)
	}
	// The driver dials lazily, so mounting every route needs no running Mongo.
	client, err := mongo.Connect(options.Client().ApplyURI(fixture.URI))
	if err != nil {
		t.Fatal(err)
	}
	r, err := New(cfg, Deps{DB: client.Database("routes_test")})
	if err != nil {
		t.Fatal(err)
	}
	ts, g := tsRoutes(t, root), goRoutes(r)
	if len(ts) < 500 {
		t.Fatalf("read only %d TS routes; the route.ts parser has broken", len(ts))
	}
	var missing, extra []string
	for k := range ts {
		if !g[k] {
			missing = append(missing, k)
		}
	}
	for k := range g {
		if !ts[k] && !goOnlyAllowed[k] {
			extra = append(extra, k)
		}
	}
	sort.Strings(missing)
	sort.Strings(extra)
	t.Logf("TS routes %d, Go routes %d, not ported %d", len(ts), len(g), len(missing))
	if os.Getenv("ROUTES_LIST") != "" {
		if err := os.WriteFile(os.Getenv("ROUTES_LIST"), []byte(strings.Join(missing, "\n")+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if len(extra) > 0 {
		t.Errorf("Go serves %d routes that have no route.ts:\n  %s", len(extra), strings.Join(extra, "\n  "))
	}
	if os.Getenv("ROUTES_COMPLETE") != "" && len(missing) > 0 {
		t.Errorf("%d TS routes not on Go:\n  %s", len(missing), strings.Join(missing, "\n  "))
	}
}

// goOnlyAllowed lists Go routes deliberately absent from TS, each with its reason.
var goOnlyAllowed = map[string]bool{
	// Gin needs explicit GET→405 handlers beside a POST-only static sibling of a
	// GET param route (MEMORY.md): each answers 405, as Next does on that path.
	"GET /api/v1/public/hostels/:/arriving":     true,
	"GET /api/v1/public/hostels/:/inquiries":    true,
	"GET /api/v1/public/hostels/impressions":    true,
	"GET /api/v1/public/hostels/quick-register": true,
	"GET /api/v1/public/hostels/register":       true,
	// The superadmin log viewer (PHASES.md Phase 7): TS never stored its logs.
	"GET /api/v1/platform/logs":         true,
	"GET /api/v1/platform/logs/summary": true,
	// Its health strip and the superadmin system tabs (PHASES.md Phase 7): runtime
	// figures and usage aggregations TS never had.
	"GET /api/v1/platform/logs/health":         true,
	"GET /api/v1/platform/system/process":      true,
	"GET /api/v1/platform/system/active-users": true,
	// The Cron tab (PHASES.md Phase 9): run history only Go's runner writes.
	"GET /api/v1/platform/system/cron":      true,
	"GET /api/v1/platform/system/cron/runs": true,
	// Support sessions (modules/support) live in Go only: on the TS standby a
	// superadmin stays a superadmin, so hostel portals simply stay closed to them.
	"GET /api/v1/platform/support-sessions":        true,
	"POST /api/v1/platform/support-sessions":       true,
	"POST /api/v1/platform/support-sessions/:/end": true,
	"GET /api/v1/hostel-admin/support-sessions":    true,
	// Native Branding's superadmin desk (modules/nativebranding): the standby only reads a
	// brand (GET /public/brand is on both); changing one waits for the VPS.
	"GET /api/v1/platform/native-brands":                  true,
	"POST /api/v1/platform/native-brands":                 true,
	"GET /api/v1/platform/native-brands/:":                true,
	"PATCH /api/v1/platform/native-brands/:":              true,
	"POST /api/v1/hostel-admin/native-branding/change":    true,
	"POST /api/v1/platform/native-brands/:/accept":        true,
	"POST /api/v1/platform/native-brands/:/switch":        true,
	"PUT /api/v1/platform/native-brands/:/address":        true,
	"POST /api/v1/platform/native-brands/:/address/check": true,
	"PUT /api/v1/platform/native-brands/:/mail":           true,
	"POST /api/v1/platform/native-brands/:/mail/check":    true,
	"POST /api/v1/platform/native-brands/:/bills":         true,
	"POST /api/v1/platform/native-brands/:/go-live":       true,
	"POST /api/v1/platform/native-brands/:/preview":       true,
	"POST /api/v1/platform/native-brands/:/testers":       true,
	"DELETE /api/v1/platform/native-brands/:/testers/:":   true,
	"GET /api/v1/platform/native-brands/:/agreement":      true,
	// The owner's page: the standby shows where it stands (GET) and takes a payment. Setting it
	// up needs Resend, R2's rule and the signed copy, which are Go's.
	"PATCH /api/v1/hostel-admin/native-branding":              true,
	"POST /api/v1/hostel-admin/native-branding/request":       true,
	"POST /api/v1/hostel-admin/native-branding/approve":       true,
	"POST /api/v1/hostel-admin/native-branding/testers":       true,
	"DELETE /api/v1/hostel-admin/native-branding/testers/:":   true,
	"POST /api/v1/hostel-admin/native-branding/address/check": true,
	"POST /api/v1/hostel-admin/native-branding/mail/check":    true,
	"GET /api/v1/hostel-admin/native-branding/agreement":      true,
	"POST /api/v1/hostel-admin/native-branding/agreement":     true,
	"POST /api/v1/public/native-pictures":                     true, // the standby takes no request, so no picture of one
	"DELETE /api/v1/public/native-pictures/:":                 true,
	"GET /api/v1/public/native-names/:":                       true, // for the same package
	"POST /api/v1/hostel-admin/native-branding/problem":       true, // the desk that hears it is Go only
	"POST /api/v1/platform/native-brands/:/updates":           true,
	"POST /api/v1/cron/native-mail":                           true, // the standby runs no jobs
	"POST /api/v1/cron/app-release":                           true, // read on that desk only
}

// TestRouteBudgetsAreRoutes: a typo in routeBudgets would silently leave a long
// route on the default deadline.
func TestRouteBudgetsAreRoutes(t *testing.T) {
	cfg, _, err := config.Parse(func(k string) (string, bool) { v, ok := contractEnv[k]; return v, ok })
	if err != nil {
		t.Fatal(err)
	}
	client, err := mongo.Connect(options.Client().ApplyURI(fixture.URI))
	if err != nil {
		t.Fatal(err)
	}
	r, err := New(cfg, Deps{DB: client.Database("routes_test")})
	if err != nil {
		t.Fatal(err)
	}
	have := map[string]bool{}
	for _, rt := range r.Routes() {
		have[rt.Path] = true
	}
	for path := range routeBudgets {
		if !have[path] {
			t.Errorf("routeBudgets names %s, which no route serves", path)
		}
	}
}

var tsMaxDuration = regexp.MustCompile(`export const maxDuration = (\d+)`)

// TestRouteBudgetsCoverTS: ten routes TS lets run past 30 s were cut off at 30 s here,
// "Add all" among them, because nobody copied their maxDuration (MV-1).
func TestRouteBudgetsCoverTS(t *testing.T) {
	root := "../../../apps/web/src/app/api/v1"
	if _, err := os.Stat(root); err != nil {
		t.Skip("no TS routes:", err)
	}
	budgets := map[string]time.Duration{}
	for path, d := range routeBudgets {
		budgets[ginParam.ReplaceAllString(path, ":")] = d
	}
	param := regexp.MustCompile(`\[[^\]]+\]`)
	err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Name() != "route.ts" {
			return err
		}
		src, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		m := tsMaxDuration.FindSubmatch(src)
		rel, _ := filepath.Rel(root, filepath.Dir(p))
		path := "/api/v1/" + param.ReplaceAllString(filepath.ToSlash(rel), ":")
		if m == nil || strings.HasPrefix(path, "/api/v1/cron/") { // the jobs carry their own
			return nil
		}
		n, _ := strconv.Atoi(string(m[1]))
		want, have := time.Duration(n)*time.Second, budgets[path]
		if have == 0 {
			have = httpx.DefaultDeadline
		}
		if have < want {
			t.Errorf("%s may run %s in TS and only %s here", path, want, have)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
