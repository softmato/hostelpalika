import type { NextRequest } from "next/server";

import { ApiAuthError, loadApiPrincipal } from "@/lib/api-auth";
import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { AuthServiceError } from "@/modules/auth/auth.service";
import { moveSchema } from "@/modules/auth/auth.validation";
import { makeMoveCode } from "@/modules/auth/move.service";

export const runtime = "nodejs";

/** A code that opens this account at their own hostel's address, or back at ours (`move.service`). */
export async function POST(request: NextRequest) {
  try {
    // Not requireApiPrincipal: a person who still owes the app-lock PIN may move, and is asked for it there.
    const principal = await loadApiPrincipal(request);
    if (!principal) throw new ApiAuthError("Authentication is required.");

    return successResponse(await makeMoveCode(principal, moveSchema.parse(await request.json())), "Ready to move");
  } catch (error) {
    if (error instanceof AuthServiceError) {
      return errorResponse(error.message, error.errorCode, error.status);
    }

    return handleRouteError(error);
  }
}
