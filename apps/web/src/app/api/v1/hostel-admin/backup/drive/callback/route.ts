import { NextResponse, type NextRequest } from "next/server";

import { siteUrl } from "@/lib/site";
import { completeDriveConnect } from "@/modules/backup/backup.service";
import { nativeBrandAtHost } from "@/modules/native-brand/native-brand.service";

export const runtime = "nodejs";

/** After the app's own link name. */
const APP_RETURN = "://manage/backup";

/**
 * Google's redirect after the owner allows Drive. No session rides on it — the
 * signed `state` says who started it, and ownership is checked again there.
 * Only a word goes back in the URL, never a code or token.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state") ?? "";
  // Read only to pick where to send the owner back; its signature is checked in the service.
  let target = new URL("/hostel-admin/backup", siteUrl()).toString();

  try {
    const said = JSON.parse(Buffer.from(state.split(".")[0] ?? "", "base64url").toString("utf8"));
    // Only an address on our own list, so the unsigned word cannot send them elsewhere.
    const at = typeof said?.o === "string" ? await nativeBrandAtHost(said.o) : null;
    // A client's app is named after its slug (apps/mobile/brands/index.js).
    if (said?.f === "app") target = `${at?.slug ?? "hostelpalika"}${APP_RETURN}`;
    else if (at?.web?.host) target = `https://${at.web.host}/hostel-admin/backup`;
  } catch {
    // unreadable state: the web page is safe either way
  }

  try {
    if (!code) throw new Error("no code");

    await completeDriveConnect(code, state);

    return NextResponse.redirect(`${target}?drive=connected`);
  } catch {
    return NextResponse.redirect(`${target}?drive=failed`);
  }
}
