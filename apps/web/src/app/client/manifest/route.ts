import { UNNAMED_BRAND } from "@/lib/client-brand";
import { requestBrand } from "@/lib/client-brand-server";
import { webManifest } from "@/lib/web-manifest";

/** `/manifest.webmanifest` on a client's address (`proxy.ts`): what installs is that client's app. */
export async function GET(request: Request) {
  const agent = request.headers.get("user-agent") ?? "";
  const device = /iPhone|iPad|iPod/.test(agent) ? "iphone" : /Android/.test(agent) ? "android" : "desktop";
  const answer = await requestBrand();
  if (!answer) return new Response("Not found", { status: 404 }); // our own address

  return Response.json(await webManifest(device, answer.brand ?? UNNAMED_BRAND), { headers: { "Cache-Control": "private, no-cache", "Content-Type": "application/manifest+json" } });
}
