package email

import (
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
