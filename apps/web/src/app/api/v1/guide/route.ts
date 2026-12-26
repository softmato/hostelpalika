import type { NextRequest } from "next/server";

import { guideReaderForRole } from "@hostel/shared/guide/guide";

import { loadApiPrincipal } from "@/lib/api-auth";
import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { guideFor } from "@/modules/guide/guide.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The user guide, for accounts with a portal only: signed out is 401, an account
 * with no portal (anyone can sign up for one) is 403. Never cached in between —
 * the answer depends on who asks, and the pictures carry short-lived signatures.
 */
export async function GET(request: NextRequest) {
  try {
    const principal = await loadApiPrincipal(request);
    if (!principal) {
      const expired = /^Bearer\s+\S/i.test(request.headers.get("authorization") ?? "");
      return errorResponse(expired ? "Your session has expired." : "Authentication is required.", "UNAUTHENTICATED", 401);
    }
    const reader = guideReaderForRole(principal.role);
    if (reader === "visitor") {
      return errorResponse("This role is not allowed to perform this action.", "FORBIDDEN", 403);
    }
    const result = await guideFor(reader);

    if (!result) {
      return errorResponse("The guide could not be loaded. Try again in a minute.", "GUIDE_UNAVAILABLE", 503);
    }
    const response = successResponse(result, "Guide loaded");
    response.headers.set("cache-control", "private, no-store");
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
