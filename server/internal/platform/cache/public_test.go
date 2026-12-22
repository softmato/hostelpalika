package cache

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// PublicChanged reaches the web with its secret; no secret, no call; nil is safe.
func TestPublicChangedPingsWeb(t *testing.T) {
	got := make(chan string, 2)
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.Method + " " + r.URL.RequestURI() + " " + r.Header.Get("Authorization")
	}))
	defer web.Close()

	(&Cache{Web: Web{URL: web.URL}}).PublicChanged(context.Background()) // no secret
	(*Cache)(nil).PublicChanged(context.Background())
	PublicChangedOn(context.Background(), nil)
	(&Cache{Web: Web{URL: web.URL, Secret: "s3"}}).PublicChanged(context.Background())

	select {
	case call := <-got:
		if call != "POST /api/revalidate Bearer s3" {
			t.Fatalf("web got %q", call)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("web never called")
	}
	select {
	case call := <-got:
		t.Fatalf("unexpected second call %q", call)
	case <-time.After(200 * time.Millisecond):
	}
}

// SiteChanged asks the web to drop every page, not just the listing ones.
func TestSiteChangedScopesWholeSite(t *testing.T) {
	got := make(chan string, 1)
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.URL.RequestURI()
	}))
	defer web.Close()

	(&Cache{Web: Web{URL: web.URL, Secret: "s3"}}).SiteChanged(context.Background())
	select {
	case uri := <-got:
		if uri != "/api/revalidate?scope=site" {
			t.Fatalf("web got %q", uri)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("web never called")
	}
}

// Extra copies of the site (Vercel and the VPS during the move) hear it too.
func TestPublicChangedPingsEveryCopy(t *testing.T) {
	got := make(chan string, 2)
	serve := func(name string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { got <- name + r.URL.Path }))
	}
	a, b := serve("a"), serve("b")
	defer a.Close()
	defer b.Close()

	(&Cache{Web: Web{URL: a.URL, Extra: []string{b.URL + "/"}, Secret: "s3"}}).PublicChanged(context.Background())
	for _, want := range []string{"a/api/revalidate", "b/api/revalidate"} {
		select {
		case call := <-got:
			if call != want {
				t.Fatalf("got %q, want %q", call, want)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("%s never called", want)
		}
	}
}

// HostelChanged names the hostel so the web drops only its page; an unknown
// slug, or no lookup at all, falls back to every listing page.
func TestHostelChangedNamesTheHostel(t *testing.T) {
	got := make(chan string, 3)
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.URL.RequestURI()
	}))
	defer web.Close()

	slugs := map[string]string{"a1": "green view/boys"}
	slugOf := func(_ context.Context, id string) string { return slugs[id] }
	for _, tc := range []struct {
		name string
		web  Web
		id   string
		want string
	}{
		{"known", Web{URL: web.URL, Secret: "s3", SlugOf: slugOf}, "a1", "/api/revalidate?hostel=green+view%2Fboys"},
		{"unknown slug", Web{URL: web.URL, Secret: "s3", SlugOf: slugOf}, "zz", "/api/revalidate"},
		{"no lookup", Web{URL: web.URL, Secret: "s3"}, "a1", "/api/revalidate"},
	} {
		HostelChangedOn(context.Background(), &Cache{Web: tc.web}, tc.id)
		select {
		case uri := <-got:
			if uri != tc.want {
				t.Fatalf("%s: web got %q, want %q", tc.name, uri, tc.want)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("%s: web never called", tc.name)
		}
	}
	(*Cache)(nil).HostelChanged(context.Background(), "a1")
	HostelChangedOn(context.Background(), nil, "a1")
}
