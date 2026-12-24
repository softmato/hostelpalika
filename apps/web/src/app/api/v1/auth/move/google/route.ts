import type { NextRequest } from "next/server";

import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { rateLimitPublicForm } from "@/lib/rate-limit";
import { AuthServiceError } from "@/modules/auth/auth.service";
import { moveGoogleSchema } from "@/modules/auth/auth.validation";
import { makeGoogleMoveCode } from "@/modules/auth/move.service";

export const runtime = "nodejs";

/** Google's answer to somebody signing in at a client's address, turned into a code for there (`move.service`). */
export async function POST(request: NextRequest) {
  try {
    const limited = rateLimitPublicForm(request, { limit: 60, namespace: "auth-google", windowMs: 15 * 60 * 1000 });
    if (limited) return limited;

    return successResponse(await makeGoogleMoveCode(moveGoogleSchema.parse(await request.json())), "Ready to move");
  } catch (error) {
    if (error instanceof AuthServiceError) {
      return errorResponse(error.message, error.errorCode, error.status);
    }

    return handleRouteError(error);
  }
}
