import { brandEmail, emailLayout } from "@hostel/shared/email/templates/layout";
import { describe, expect, it } from "vitest";

// Same cases as server/internal/platform/email/brand_test.go.
describe("brandEmail", () => {
  const html = emailLayout({ bodyHtml: "<p>Body</p>", heading: "Rent due" });

  it("puts the hostel's logo and name where the platform name was", () => {
    const out = brandEmail(html, { logoUrl: "https://cdn.example/logo.png?a=1&b=2", name: "Ram & Sita" });
    expect(out).toContain(
      `color:#0a8a4b;"><img src="https://cdn.example/logo.png?a=1&amp;b=2" alt="" height="32" style="height:32px;width:auto;max-width:120px;border-radius:6px;vertical-align:middle;margin-right:10px;"><span style="vertical-align:middle;">Ram &amp; Sita</span></td>`,
    );
    expect(out).toContain("Sent by HostelPalika");
  });

  it("leaves mail alone with no branding or no layout", () => {
    expect(brandEmail(html, null)).toBe(html);
    expect(brandEmail(html, { logoUrl: null, name: null })).toBe(html);
    expect(brandEmail("<p>bare</p>", { logoUrl: null, name: "X" })).toBe("<p>bare</p>");
  });
});
