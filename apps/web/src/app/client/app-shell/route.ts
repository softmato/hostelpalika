import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { hostelTheme } from "@hostel/shared/brand/themes";
import { escapeHtml } from "@hostel/shared/email/templates/layout";

import { readAppFile } from "@/lib/app-file";
import { UNNAMED_BRAND } from "@/lib/client-brand";
import { requestBrand } from "@/lib/client-brand-server";

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(" ");

/** The page's own sheets (install, notifications, new version) sit outside the app, so the app's colours never reach them. */
function sheets(color: string | null | undefined) {
  const { dark, light } = hostelTheme(color);

  return `<style>.pwa-sheet{--primary:${rgb(light.accent)}}.dark .pwa-sheet{--primary:${rgb(dark.accent)}}.dark .pwa-sheet button[data-action]{color:${dark.on}}</style>`;
}

/**
 * The phone web app's page on a client's address (`proxy.ts`). The build is one for everybody;
 * an iPhone reads the name for the Home Screen from this page, so it has to say theirs.
 */
export async function GET() {
  const answer = await requestBrand();
  const page = answer && (await readAppFile("public", "app", "index.html"));
  if (!page) return new Response("Not found", { status: 404 });

  const brand = answer.brand ?? UNNAMED_BRAND;
  // Read by the app as it starts (`apps/mobile/src/lib/client-brand.ts`), offline too.
  const inline = `${sheets(brand.color)}<script>window.clientBrand=${JSON.stringify(brand).replace(/</g, "\\u003c")}</script></head>`;

  return new Response(page.toString("utf8").replaceAll(PLATFORM_NAME, () => escapeHtml(brand.name)).replace("</head>", () => inline), {
    headers: { "Cache-Control": "private, no-cache", "Content-Type": "text/html; charset=utf-8" },
  });
}
