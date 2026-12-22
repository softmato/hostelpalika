package cache

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// PublicScope is the version every signed-out read is cached under
// (Respond with []string{PublicScope}), so one PublicChanged drops them all.
const PublicScope = "public"

// PublicTTL: how long a public entry lives without a PublicChanged. It is the
// window TS already promised (PUBLIC_CACHE stale-while-revalidate=600), so a
// change whose write path misses the call still shows within it.
const PublicTTL = 10 * time.Minute

// Web is the Next.js site: its server-rendered public pages keep a 6 h copy of
// these reads until POST {URL}/api/revalidate clears them.
type Web struct {
	URL    string // APP_URL, no trailing slash
	Secret string // REVALIDATE_SECRET; empty = the web is never called
	// Extra copies of the site to tell as well (REVALIDATE_EXTRA_URLS): during the
	// move from Vercel both serve pages, and going back must not show old beds.
	Extra []string
	// SlugOf finds a hostel's public slug for HostelChanged; nil or "" falls
	// back to PublicChanged's every-listing drop.
	SlugOf func(ctx context.Context, hostelID string) string
}

// PublicChangedOn is PublicChanged on a field typed as realtime.Bumper: the
// cache passes, a test fake or nil is skipped.
func PublicChangedOn(ctx context.Context, b any) {
	if c, ok := b.(*Cache); ok {
		c.PublicChanged(ctx)
	}
}

var webClient = &http.Client{Timeout: 5 * time.Second}

// HostelChangedOn is HostelChanged on a field typed as realtime.Bumper.
func HostelChangedOn(ctx context.Context, b any, hostelID string) {
	if c, ok := b.(*Cache); ok {
		c.HostelChanged(ctx, hostelID)
	}
}

// HostelChanged: one hostel's beds or rates changed. The web drops the list
// pages and that hostel's own page, not every hostel page — a bed change used
// to re-render all of them on their next visit, which was most of the web's
// Vercel CPU and ISR writes. Only for fields no other hostel's page shows
// (otherBranches carries name, place and photo, so profile saves stay broad).
func (c *Cache) HostelChanged(ctx context.Context, hostelID string) {
	if c == nil {
		return
	}
	if c.Web.SlugOf == nil {
		c.publicChanged(ctx, "")
		return
	}
	c.Bump(ctx, PublicScope)
	if c.Web.URL == "" || c.Web.Secret == "" {
		return
	}
	go func() {
		lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		query := ""
		if slug := c.Web.SlugOf(lctx, hostelID); slug != "" {
			query = "?hostel=" + url.QueryEscape(slug)
		}
		c.postWeb(query)
	}()
}

// PublicChanged is revalidatePublicPages: something a listing shows changed, so
// the cached public reads here and the web's listing pages are both dropped.
// Never fails and never holds up the write that called it.
func (c *Cache) PublicChanged(ctx context.Context) { c.publicChanged(ctx, "") }

// SiteChanged: the website config changed. Every web page renders it, so the
// web drops all of them, not only the listing pages PublicChanged clears —
// that whole-site drop on every bed change was the web's Vercel ISR bill.
func (c *Cache) SiteChanged(ctx context.Context) { c.publicChanged(ctx, "?scope=site") }

func (c *Cache) publicChanged(ctx context.Context, query string) {
	if c == nil {
		return
	}
	c.Bump(ctx, PublicScope)
	if c.Web.URL == "" || c.Web.Secret == "" {
		return
	}
	// ponytail: one POST per call; a burst of writes sends a few, which the
	// web absorbs (revalidateTag only marks the pages stale). Coalesce if it shows up.
	go c.postWeb(query)
}

func (c *Cache) postWeb(query string) {
	for _, base := range append([]string{c.Web.URL}, c.Web.Extra...) {
		c.postOne(strings.TrimRight(base, "/"), query)
	}
}

func (c *Cache) postOne(base, query string) {
	req, err := http.NewRequest(http.MethodPost, base+"/api/revalidate"+query, nil)
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+c.Web.Secret)
	res, err := webClient.Do(req)
	if err == nil {
		_ = res.Body.Close()
		if res.StatusCode == http.StatusOK {
			return
		}
		slog.Warn("web revalidate refused", "category", "cache", "status", res.StatusCode)
		return
	}
	slog.Warn("web revalidate failed", "category", "cache", "error", err.Error())
}
