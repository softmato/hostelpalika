import type { NextRequest } from "next/server";

import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { clientIp } from "@/lib/client-ip";
import { shouldExposeRefreshToken } from "@/lib/mobile-auth";
import { rateLimitPublicForm } from "@/lib/rate-limit";
import { applySessionCookies } from "@/lib/session-cookies";
import { AuthServiceError } from "@/modules/auth/auth.service";
import { arriveSchema } from "@/modules/auth/auth.validation";
import { arriveWithCode } from "@/modules/auth/move.service";

export const runtime = "nodejs";

/** Signs in the person who came with a code from the other address (`move.service`). */
export async function POST(request: NextRequest) {
  try {
    const limited = rateLimitPublicForm(request, { limit: 60, namespace: "auth-arrive", windowMs: 15 * 60 * 1000 });
    if (limited) return limited;

    const input = arriveSchema.parse(await request.json());
    const result = await arriveWithCode(input, {
      ipAddress: clientIp(request),
      userAgent: request.headers.get("user-agent") ?? undefined,
    });
    const mobile = shouldExposeRefreshToken(request.headers);
    const response = successResponse(
      { accessToken: result.accessToken, ...(mobile ? { refreshToken: result.refreshToken } : {}), user: result.user },
      "Signed in",
    );

    return mobile ? response : await applySessionCookies(request, response, result);
  } catch (error) {
    if (error instanceof AuthServiceError) {
      return errorResponse(error.message, error.errorCode, error.status);
    }

    return handleRouteError(error);
  }
}
