import { NextResponse, type NextRequest } from "next/server";

import { requestBrand } from "@/lib/client-brand-server";
import { loadSiteConfig } from "@/lib/site-config-server";
import { originHere } from "@/modules/native-brand/links";

export const dynamic = "force-dynamic";

/**
 * The one link the team's QR codes and the install banner point at.
 *
 * - Android: the Play listing, or the uploaded APK when the Play link is
 *   blank (the browser starts the download straight away).
 * - iPhone/iPad: there is no App Store build yet, so the installable web app
 *   at `/app`, whose `?install` sheet walks through Add to Home Screen.
 * - Anything else (a laptop that opened the link): the Play listing.
 *
 * On a client's own address (docs/NATIVE_BRANDING.md §6) all three are the client's: their Play
 * app, or their web app until they have one, and their portal on a laptop. What their package
 * does not have is their portal too.
 *
 * A redirect rather than a page, so the stored URLs can change without any
 * printed QR going stale.
 */
export async function GET(request: NextRequest) {
  const agent = request.headers.get("user-agent") ?? "";
  const android = /Android/i.test(agent);
  const client = await requestBrand();

  const webApp = client?.brand?.webApp !== false;
  if (webApp && (/iPhone|iPad|iPod/i.test(agent) || (client && android && !client.brand?.androidUrl))) {
    return NextResponse.redirect(new URL("/app?install", await originHere()));
  }

  const { apps } = await loadSiteConfig();
  const target = client
    ? (android && client.brand?.androidUrl) || "/login"
    : apps.androidPlayUrl || (android && apps.androidApkUrl) || "/";

  // Not `request.url`: in the image that is the container's own address.
  return NextResponse.redirect(new URL(target, await originHere()));
}
