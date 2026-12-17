import type { NextRequest } from "next/server";

import { handleRouteError, successResponse } from "@/lib/api-response";
import { rateLimitPublicForm } from "@/lib/rate-limit";
import { checkAdmissionForm } from "@/modules/residents/admission-form.service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ token: string }> };

/** Checked while the form is filled: this phone or email is already here, or already waiting. */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const limited = rateLimitPublicForm(request, { limit: 60, namespace: "admission-form-check" });

    if (limited) return limited;

    const { token } = await context.params;
    const query = request.nextUrl.searchParams;

    return successResponse(
      await checkAdmissionForm(token, {
        email: query.get("email") ?? undefined,
        phone: query.get("phone") ?? undefined,
      }),
      "Checked",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
