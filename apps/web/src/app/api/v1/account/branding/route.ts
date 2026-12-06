import type { NextRequest } from "next/server";

import { requireApiPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { withEtag } from "@/lib/etag";
import { brandingForReader } from "@/modules/hostels/hostel-branding.service";

export const runtime = "nodejs";

/** The name and logo this reader's screens show in place of the platform's, or null. Any signed-in role. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireApiPrincipal(request);

    return withEtag(request, successResponse({ branding: await brandingForReader(principal) }, "Branding loaded"));
  } catch (error) {
    return handleRouteError(error);
  }
}
