package guide

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
)

// The guide is for the portals only: a stranger, and an account anyone can sign
// up for, are refused before the content is even read (R2 is nil here).
func TestOnlyPortalAccountsReachTheGuide(t *testing.T) {
	gin.SetMode(gin.TestMode)
	tokens := auth.NewTokens("access", "refresh", time.Hour, time.Hour)
	r := gin.New()
	(&Handler{Guards: authz.New(tokens, nil, nil, nil, nil), Now: time.Now}).Register(r.Group("/api/v1"))

	for role, want := range map[string]int{"": http.StatusUnauthorized, "PUBLIC": http.StatusForbidden, "CREATOR": http.StatusForbidden} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/guide", nil)
		if role != "" {
			token, err := tokens.SignAccess(auth.TokenInput{UserID: "6c0000000000000000000001", Role: role})
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != want {
			t.Errorf("%q: answered %d, want %d: %s", role, w.Code, want, w.Body)
		}
	}
}
