import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { withEtag } from "@/lib/etag";
import { backlinkSchema, getBacklink, saveBacklink } from "@/modules/hostels/hostel-backlink.service";

export const runtime = "nodejs";

/** The page that links to the hostel's HostelPalika page, its last check, and the page to link to. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const result = await getBacklink(principal, request.nextUrl.searchParams.get("hostelId") ?? undefined);

    return withEtag(request, successResponse(result, "Link loaded"));
  } catch (error) {
    return handleRouteError(error);
  }
}

/** Saves the linking page and checks it now. An empty url clears it. */
export async function PUT(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const result = await saveBacklink(principal, backlinkSchema.parse(await request.json()));

    return successResponse(result, "Link checked");
  } catch (error) {
    return handleRouteError(error);
  }
}
