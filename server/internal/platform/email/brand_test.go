package email

import (
	"context"
	"strings"
	"testing"
)

// Same cases as apps/web/src/lib/brand-email.test.ts.
func TestBrandEmail(t *testing.T) {
	html := EmailLayout(Layout{BodyHTML: "<p>Body</p>", Heading: "Rent due"})
	out := BrandEmail(html, &Brand{LogoURL: "https://cdn.example/logo.png?a=1&b=2", Name: "Ram & Sita"})
	want := `color:#0a8a4b;"><img src="https://cdn.example/logo.png?a=1&amp;b=2" alt="" height="32" style="height:32px;width:auto;max-width:120px;border-radius:6px;vertical-align:middle;margin-right:10px;"><span style="vertical-align:middle;">Ram &amp; Sita</span></td>`
	if !strings.Contains(out, want) || !strings.Contains(out, "Sent by HostelPalika") {
		t.Fatalf("branded header missing:\n%s", out)
	}
	if BrandEmail(html, nil) != html || BrandEmail(html, &Brand{}) != html || BrandEmail("<p>bare</p>", &Brand{Name: "X"}) != "<p>bare</p>" {
		t.Fatal("unbranded mail changed")
	}
}

// The same cases as links.test.ts.
func TestInTheirName(t *testing.T) {
	for in, want := range map[string]string{
		`Reset your HostelPalika password`:                                                 `Reset your Wow Residency password`,
		`<p title="HostelPalika">HostelPalika's app, HostelPalika.</p>`:                    `<p title="HostelPalika">Wow Residency's app, Wow Residency.</p>`,
		"<b>HostelPalika</b>\nHostelPalika&#847;":                                          "<b>Wow Residency</b>\nWow Residency&#847;",
		`Sent by HostelPalika · Powered by Softmato<br>`:                                   `Sent by HostelPalika · Powered by Softmato<br>`,
		`<a href="https://x.test/HostelPalika">https://x.test/HostelPalika</a>`:            `<a href="https://x.test/HostelPalika">https://x.test/HostelPalika</a>`,
		`info@HostelPalika.com, HostelPalika.com and https://hostelpalika.com/a?b=c&amp;d`: `info@HostelPalika.com, HostelPalika.com and https://hostelpalika.com/a?b=c&amp;d`,
	} {
		if got := inTheirName(in, "Wow Residency"); got != want {
			t.Errorf("%s\n got %s\nwant %s", in, got, want)
		}
	}
}

// A hostel's own mail wears its look; what HostelPalika writes to it about its account does not.
func TestOursKeepsOurLook(t *testing.T) {
	s := &Sender{Branding: func(context.Context, string) *Brand { return &Brand{Name: "Wow Residency"} }}
	html := EmailLayout(Layout{BodyHTML: "<p>Body</p>", Heading: "Rent due"})
	for ours, look := range map[bool]bool{false: true, true: false} {
		got := s.dress(context.Background(), Message{HTML: html, HostelID: "h", Ours: ours}, Identity{}, map[string]*Brand{}).HTML
		if strings.Contains(got, "Wow Residency") != look || (got == html) == look {
			t.Fatalf("ours %v: %s", ours, got)
		}
	}
}
