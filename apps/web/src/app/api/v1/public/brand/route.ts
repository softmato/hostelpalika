import type { NextRequest } from "next/server";

import { loadApiPrincipal } from "@/lib/api-auth";
import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { nativeBrandAtHost, nativeBrandOfApp, publicBrand } from "@/modules/native-brand/native-brand.service";

export const runtime = "nodejs";

/**
 * The Native Brand at a client's address (`?host=`) or of an installed app (`?app=`), with
 * whether it shows: docs/NATIVE_BRANDING.md B5. Unknown addresses are 404.
 */
export async function GET(request: NextRequest) {
  try {
    const host = request.nextUrl.searchParams.get("host");
    const app = request.nextUrl.searchParams.get("app");
    const row = host ? await nativeBrandAtHost(host) : await nativeBrandOfApp(app ?? "");
    let shown = publicBrand(row);
    // Only a brand in Preview depends on who asks.
    const preview = shown?.state === "PREVIEW";
    if (preview) shown = publicBrand(row, (await loadApiPrincipal(request).catch(() => null))?.userId);

    if (!shown) {
      return errorResponse("No hostel portal at this address.", "BRAND_NOT_FOUND", 404);
    }

    return successResponse(shown, "Brand loaded", {
      headers: { "Cache-Control": preview ? "private, no-store" : "public, max-age=30" },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
