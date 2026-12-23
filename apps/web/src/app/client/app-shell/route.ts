import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { escapeHtml } from "@hostel/shared/email/templates/layout";

import { readAppFile } from "@/lib/app-file";
import { UNNAMED_BRAND } from "@/lib/client-brand";
import { requestBrand } from "@/lib/client-brand-server";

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
  const inline = `<script>window.clientBrand=${JSON.stringify(brand).replace(/</g, "\\u003c")}</script></head>`;

  return new Response(page.toString("utf8").replaceAll(PLATFORM_NAME, () => escapeHtml(brand.name)).replace("</head>", () => inline), {
    headers: { "Cache-Control": "private, no-cache", "Content-Type": "text/html; charset=utf-8" },
  });
}
