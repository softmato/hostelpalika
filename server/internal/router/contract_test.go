package router

import (
	"bytes"
	"context"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/softmato/hostelpalika/server/internal/contract"
	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

// contractEnv is the environment the TS server is recorded under
// (TESTING.md §3): contract secrets, no Resend/Upstash/Pusher keys.
var contractEnv = map[string]string{
	"APP_ENV":           "development",
	"APP_URL":           "http://localhost:3000",
	"MONGODB_URI":       fixture.URI,
	"JWT_ACCESS_SECRET": fixture.AccessSecret, "JWT_REFRESH_SECRET": fixture.RefreshSecret,
	"OTP_HASH_SECRET":              fixture.OTPSecret,
	"GOOGLE_CLIENT_ID":             fixture.GoogleClient,
	"GOOGLE_CLIENT_SECRET":         "contract-google-secret",
	"PERSONAL_DATA_ENCRYPTION_KEY": "0000000000000000000000000000000000000000000000000000000000000001",
	"FINANCE_MASTER_KEY":           "0000000000000000000000000000000000000000000000000000000000000002",
	"CRON_SECRET":                  "contract-cron-secret",
	"ALLOW_DEV_ATLAS_HOST":         os.Getenv("ALLOW_DEV_ATLAS_HOST"),
	"IN_PROCESS_CACHE":             "off",
}

// TestContract replays every recorded TS response against the Go router.
// health/ needs nothing; every other group runs on the fixture database,
// reset before each file, and is skipped when Mongo is down.
func TestContract(t *testing.T) {
	files, err := contract.Files("../../testdata/contract")
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatal("no contract cases found")
	}
	cfg, _, err := config.Parse(func(k string) (string, bool) { v, ok := contractEnv[k]; return v, ok })
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	var deps Deps
	if client, db, err := appmongo.Connect(ctx, fixture.URI); err == nil {
		defer func() { _ = client.Disconnect(ctx) }()
		deps.DB = db
	}
	limitAs = func(c *gin.Context, userID string) string { return userID + c.GetHeader("User-Agent") }
	r, err := New(cfg, deps)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		needsDB := filepath.Base(filepath.Dir(f)) != "health"
		cases, err := contract.Load(f)
		if err != nil {
			t.Fatal(err)
		}
		t.Run(filepath.Base(filepath.Dir(f))+"/"+strings.TrimSuffix(filepath.Base(f), ".json"), func(t *testing.T) {
			if needsDB {
				if deps.DB == nil {
					t.Skip("contract Mongo not running")
				}
				if err := fixture.ResetGroup(ctx, deps.DB, filepath.Base(filepath.Dir(f))); err != nil {
					t.Fatal(err)
				}
			}
			vars := map[string]string{}
			finding, acceptRe := acceptSpec()
			changed := false
			for i, c := range cases {
				if c.Response == nil {
					t.Fatal(c.Name + ": not recorded yet: go run ./cmd/dev record " + f)
				}
				method, path, headers, raw := c.Request.Prepare(vars)
				var body io.Reader
				if raw != nil {
					body = bytes.NewReader(raw)
				}
				req := httptest.NewRequest(method, path, body)
				for k, v := range headers {
					req.Header.Set(k, v)
				}
				w := httptest.NewRecorder()
				r.ServeHTTP(w, req)
				cookies := w.Header().Values("Set-Cookie")
				diffs := contract.Diff(c, w.Code, w.Header().Get("Content-Type"), cookies, w.Body.Bytes())
				if len(diffs) > 0 && acceptRe != nil && acceptRe.MatchString(c.Name) {
					cases[i].Response.Status, cases[i].Response.ContentType, cases[i].Response.Body = w.Code, w.Header().Get("Content-Type"), append([]byte(nil), w.Body.Bytes()...)
					cases[i].Corrected, changed, diffs = finding, true, nil
				}
				for _, d := range diffs {
					t.Errorf("%s: %s", c.Name, d)
				}
				for _, d := range contract.DiffLocation(c, w.Header().Get("Location")) {
					t.Errorf("%s: %s", c.Name, d)
				}
				contract.Collect(c, cookies, w.Body.Bytes(), vars)
			}
			if changed {
				if err := contract.Save(f, cases); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

// acceptSpec reads CONTRACT_ACCEPT="<finding>|<case name regexp>": Go's answer replaces
// the recording of the matching cases that differ, marked corrected. Only for a TS bug
// already logged under that finding (RULES.md §2), and run with a -run filter for one file.
func acceptSpec() (string, *regexp.Regexp) {
	finding, expr, ok := strings.Cut(os.Getenv("CONTRACT_ACCEPT"), "|")
	if !ok {
		return "", nil
	}
	return finding, regexp.MustCompile(expr)
}
