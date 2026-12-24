package nativebrand

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
)

// Whose address a request is on, what may be written from another site's page, and the list
// that could never be read: our own site answers, a client's address waits.
func TestMiddleware(t *testing.T) {
	wow := &Row{HostelID: bson.NewObjectID()}
	wow.Web.Host = "portal.wow.test"
	read := &Store{TTL: time.Hour, at: time.Now(), rows: []*Row{wow}}
	unread := &Store{TTL: time.Hour, at: time.Now(), err: errors.New("database is away")}
	for name, tc := range map[string]struct {
		store                *Store
		method, host, origin string
		want                 int // 200 on ours, 202 on the client's
	}{
		"their own page":           {read, "POST", "portal.wow.test", "https://portal.wow.test", 202},
		"their own page, a port":   {read, "POST", "portal.wow.test", "http://Portal.wow.test:3000", 202},
		"the phone app":            {read, "POST", "portal.wow.test", "", 202},
		"their other site":         {read, "POST", "portal.wow.test", "https://wow.test", 403},
		"a name that only starts":  {read, "DELETE", "portal.wow.test", "https://portal.wow.test.evil.test", 403},
		"a page without an origin": {read, "PATCH", "portal.wow.test", "null", 403},
		"their other site, a read": {read, "GET", "portal.wow.test", "https://wow.test", 202},
		"Google's answer, on ours": {read, "POST", "", "https://accounts.google.com", 200},
		"nobody's address":         {read, "GET", "portal.nobody.test", "", 404},
		"never read, theirs":       {unread, "GET", "portal.wow.test", "", 503},
		"never read, ours":         {unread, "POST", "", "https://hostelpalika.com", 200},
	} {
		r := gin.New()
		r.Use(Middleware(tc.store))
		r.Any("/x", func(c *gin.Context) {
			if At(c.Request.Context()) != nil {
				c.Status(http.StatusAccepted)
			}
		})
		req := httptest.NewRequest(tc.method, "https://api.hostelpalika.com/x", nil)
		if tc.host != "" {
			req.Header.Set(HostHeader, tc.host)
		}
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("%s: %d %s, want %d", name, w.Code, w.Body, tc.want)
		}
	}
}

func TestElsewhere(t *testing.T) {
	main, branch, other := bson.NewObjectID(), bson.NewObjectID().Hex(), bson.NewObjectID().Hex()
	s := &Store{TTL: time.Hour}
	s.families.Store(main, family{time.Now(), map[string]bool{main.Hex(): true, branch: true}})
	there := With(context.Background(), &Row{HostelID: main})
	for name, tc := range map[string]struct {
		ctx     context.Context
		hostels []string
		want    bool
		refused bool
	}{
		"ours":            {context.Background(), []string{branch, other}, false, false},
		"theirs only":     {there, []string{main.Hex(), branch}, false, false},
		"one more":        {there, []string{branch, other}, true, false},
		"nothing of them": {there, []string{other}, false, true},
	} {
		got, err := s.Elsewhere(tc.ctx, tc.hostels)
		if got != tc.want || (err != nil) != tc.refused {
			t.Errorf("%s: %v %v", name, got, err)
		}
	}
}
