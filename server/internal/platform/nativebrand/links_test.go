package nativebrand

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestRelink(t *testing.T) {
	const ours, theirs = "https://hostelpalika.com", "https://portal.wow.test"
	for in, want := range map[string]string{
		`<a href="https://hostelpalika.com/resident/payments">`:                            `<a href="https://portal.wow.test/resident/payments">`,
		`https://hostelpalika.com/login`:                                                   `https://portal.wow.test/login`,
		`https://hostelpalika.com/reset-password?token=a&amp;b=c`:                          `https://portal.wow.test/reset-password?token=a&amp;b=c`,
		`https://hostelpalika.com/wow-two/admin/billing now`:                               `https://portal.wow.test/wow-two/admin/billing now`,
		`<https://hostelpalika.com/api/v1/email-preferences/unsubscribe?token=x>`:          `<https://portal.wow.test/api/v1/email-preferences/unsubscribe?token=x>`,
		`https://hostelpalika.com/plans-pricing/checkout?link=/login`:                      `https://hostelpalika.com/plans-pricing/checkout?link=/login`,
		`https://hostelpalika.com/hostels/wow and https://hostelpalika.com/join/abc`:       `https://hostelpalika.com/hostels/wow and https://portal.wow.test/join/abc`,
		`https://hostelpalika.com, https://hostelpalika.com/ and https://hostelpalika.com`: `https://hostelpalika.com, https://hostelpalika.com/ and https://hostelpalika.com`,
		`https://hostelpalika.com/api/v1/webhooks/khalti`:                                  `https://hostelpalika.com/api/v1/webhooks/khalti`,
		`https://hostelpalika.com/residents-guide`:                                         `https://hostelpalika.com/residents-guide`,
	} {
		if got := Relink(in, ours, theirs); got != want {
			t.Errorf("%s\n got %s\nwant %s", in, got, want)
		}
		if got := Relink(in, ours, ours); got != in {
			t.Errorf("no brand, yet changed: %s", got)
		}
	}
}

// The site decides which pages exist on a client's address; a link must not lead to one
// that does not.
func TestClientPages(t *testing.T) {
	src, err := os.ReadFile("../../../../apps/web/src/lib/route-access.ts")
	if err != nil {
		t.Skip("no site beside us:", err)
	}
	m := regexp.MustCompile(`CLIENT_SCREENS =\s+/\^\\/\(\?:(.*)\)\$/;`).FindSubmatch(src)
	if m == nil || strings.ReplaceAll(string(m[1]), `\/`, "/") != strings.ReplaceAll(clientScreens, "[^/]", "[^/]") {
		t.Fatalf("CLIENT_SCREENS and clientScreens differ:\n%s\n%s", m, clientScreens)
	}
	portals := regexp.MustCompile(`CLIENT_PORTALS = \[(.*)\]`).FindSubmatch(src)
	if portals == nil {
		t.Fatal("CLIENT_PORTALS not found")
	}
	for _, p := range regexp.MustCompile(`"([^"]+)"`).FindAllSubmatch(portals[1], -1) {
		if !clientPage.MatchString(string(p[1])) || !clientPage.MatchString(string(p[1])+"/x") {
			t.Errorf("%s is on the client's address but its links stay on ours", p[1])
		}
	}
}

// The same cases as links.test.ts.
func TestMailRoute(t *testing.T) {
	for _, c := range []struct {
		domain, status string
		urgent         bool
		want           Route
	}{
		{"", "", false, Ours}, {"", "PENDING", false, Ours},
		{"mail.wow.test", "ACTIVE", false, Theirs}, {"mail.wow.test", "ACTIVE", true, Theirs},
		{"mail.wow.test", "BROKEN", false, Hold}, {"mail.wow.test", "BROKEN", true, Ours},
		{"mail.wow.test", "PENDING", false, Ours}, {"mail.wow.test", "PENDING", true, Ours},
	} {
		if got := (Mail{Domain: c.domain, Status: c.status}).Route(c.urgent); got != c.want {
			t.Errorf("%+v: %s", c, got)
		}
	}
}
