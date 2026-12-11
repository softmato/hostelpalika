import { PLATFORM_NAME, PLATFORM_SITE_URL } from "./brand";

export type BadgeTheme = "light" | "dark";

/**
 * The "Find us on HostelPalika" badge a hostel pastes into its own site's
 * footer, the way agencies show Clutch or Google Reviews. Inline styles only,
 * so it looks the same on any site; it carries `hostelpalika.com`, which is
 * what the backlink check looks for. The portals preview this exact string.
 */
export function backlinkBadgeHtml(pageUrl: string, theme: BadgeTheme = "light") {
  const dark = theme === "dark";
  const box = dark ? "#111;border:1px solid #2a2a2a;color:#fff" : "#fff;border:1px solid #dfe5e1;color:#111";
  const sub = dark ? "#a3a3a3" : "#5f6b64";
  const mark = `${PLATFORM_SITE_URL}/brand/hostelpalika-mark${dark ? "-light" : ""}.png`;

  return (
    `<a href="${pageUrl}" target="_blank" rel="noopener" title="See us on ${PLATFORM_NAME}" ` +
    `style="display:inline-flex;align-items:center;gap:10px;padding:9px 16px 9px 12px;border-radius:12px;background:${box};` +
    `font-family:system-ui,-apple-system,'Segoe UI',sans-serif;text-decoration:none;line-height:1.15">` +
    `<img src="${mark}" alt="${PLATFORM_NAME}" width="44" height="28" style="display:block">` +
    `<span style="display:block"><span style="display:block;font-size:11px;color:${sub}">Find us on</span>` +
    `<span style="display:block;font-size:16px;font-weight:700">${PLATFORM_NAME}</span></span></a>`
  );
}
