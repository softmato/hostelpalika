// Package safefetch fetches a URL a user typed without letting them point the
// server at its own network (SSRF). Every hop is checked: http(s) only, and
// the address the socket actually dials must be public — the check sits in the
// dialer, so a name that resolves somewhere else on a second look gains
// nothing. TS twin: apps/web/src/lib/safe-fetch.ts.
package safefetch

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"syscall"
	"time"
)

var ErrBlocked = errors.New("BLOCKED_ADDRESS")

var blocked = func() []netip.Prefix {
	var out []netip.Prefix
	for _, s := range []string{
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
		"192.0.0.0/24", "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/3",
		"::/127", "::ffff:0:0/96", "64:ff9b::/96", "fc00::/7", "fe80::/10", "ff00::/8",
	} {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

// Public reports whether an IP literal is a public address.
func Public(addr string) bool {
	ip, err := netip.ParseAddr(addr)
	if err != nil {
		return false
	}
	for _, p := range blocked {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}

func control(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil || !Public(host) {
		return ErrBlocked
	}
	return nil
}

// Options are the caps; zero values take the defaults (1 MB, 3 redirects, 8 s).
type Options struct {
	MaxBytes     int64
	MaxRedirects int
	Timeout      time.Duration
}

// Page is the page's HTML as text. Fails on a blocked address, a bad scheme,
// an HTTP error, a timeout or a redirect loop.
func Page(ctx context.Context, raw string, o Options) (string, error) {
	if o.MaxBytes == 0 {
		o.MaxBytes = 1_000_000
	}
	if o.MaxRedirects == 0 {
		o.MaxRedirects = 3
	}
	if o.Timeout == 0 {
		o.Timeout = 8 * time.Second
	}
	check := func(u *url.URL) error {
		if u.Scheme != "http" && u.Scheme != "https" {
			return errors.New("BAD_SCHEME")
		}
		return nil
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", err
	}
	if err := check(u); err != nil {
		return "", err
	}
	dialer := &net.Dialer{Timeout: o.Timeout, Control: control}
	client := &http.Client{
		Timeout: o.Timeout,
		Transport: &http.Transport{
			DialContext:         dialer.DialContext,
			Proxy:               nil,
			TLSHandshakeTimeout: o.Timeout,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > o.MaxRedirects {
				return errors.New("TOO_MANY_REDIRECTS")
			}
			return check(req.URL)
		},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "text/html,*/*;q=0.5")
	req.Header.Set("User-Agent", "HostelPalikaLinkCheck/1.0 (+https://hostelpalika.com)")
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return "", fmt.Errorf("HTTP_%d", res.StatusCode)
	}
	// Past the cap, judge on what arrived: the link is near the top or the foot of a small page.
	body, err := io.ReadAll(io.LimitReader(res.Body, o.MaxBytes))
	if err != nil && len(body) == 0 {
		return "", err
	}
	return string(body), nil
}
