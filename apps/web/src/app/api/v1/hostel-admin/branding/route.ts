import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { withEtag } from "@/lib/etag";
import { brandingSchema, getBrandingSettings, saveBranding } from "@/modules/hostels/hostel-branding.service";

export const runtime = "nodejs";

/** The hostel's custom branding: what is saved, whether its plan shows it, and which plan does. Owner only. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const result = await getBrandingSettings(principal, request.nextUrl.searchParams.get("hostelId") ?? undefined);

    return withEtag(request, successResponse(result, "Branding loaded"));
  } catch (error) {
    return handleRouteError(error);
  }
}

/** Saves the name and logo. 403 PLAN_FEATURE_LOCKED below the plan that includes branding. */
export async function PUT(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const result = await saveBranding(principal, brandingSchema.parse(await request.json()));

    return successResponse(result, "Branding saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
