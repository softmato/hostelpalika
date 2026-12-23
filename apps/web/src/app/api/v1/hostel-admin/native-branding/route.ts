import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { assertNativeOwner } from "@/modules/native-brand/native-billing.service";
import { ownerNativeBranding } from "@/modules/native-brand/native-owner.service";

export const runtime = "nodejs";

/** Where the owner's Native Branding stands, or what one costs. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const hostelId = principal.hostelIds?.[0];

    if (!hostelId) return errorResponse("No hostel in scope", "HOSTEL_SCOPE_REQUIRED", 403);

    await assertNativeOwner(hostelId, principal.userId);

    return successResponse(await ownerNativeBranding(hostelId), "Native Branding loaded");
  } catch (error) {
    return handleRouteError(error);
  }
}
