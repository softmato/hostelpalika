package safefetch

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPublic(t *testing.T) {
	for addr, want := range map[string]bool{
		"8.8.8.8": true, "2606:4700::1111": true,
		"127.0.0.1": false, "10.1.2.3": false, "169.254.169.254": false, "192.168.1.1": false,
		"::1": false, "::ffff:127.0.0.1": false, "fd00::1": false, "nope": false,
	} {
		if Public(addr) != want {
			t.Errorf("Public(%q) = %v", addr, !want)
		}
	}
}

func TestPageRefusesLoopback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("secret")) }))
	defer srv.Close()
	if _, err := Page(context.Background(), srv.URL, Options{}); !errors.Is(err, ErrBlocked) {
		t.Fatalf("want ErrBlocked, got %v", err)
	}
	if _, err := Page(context.Background(), "ftp://example.com/", Options{}); err == nil {
		t.Fatal("ftp accepted")
	}
}
