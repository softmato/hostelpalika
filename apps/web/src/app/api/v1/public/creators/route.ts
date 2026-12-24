import type { NextRequest } from "next/server";

import { handleRouteError, successResponse } from "@/lib/api-response";
import { rateLimitPublicForm } from "@/lib/rate-limit";
import { creatorSignupSchema, signupCreator } from "@/modules/creators/creator.service";
import { assertOurAddress } from "@/modules/native-brand/native-brand.service";

export const runtime = "nodejs";

/** A creator signs up: the account waits on its email link, the coupon on a superadmin. */
export async function POST(request: NextRequest) {
  try {
    await assertOurAddress();

    const limited = rateLimitPublicForm(request, { limit: 10, namespace: "creator-signup", windowMs: 15 * 60 * 1000 });

    if (limited) {
      return limited;
    }

    const input = creatorSignupSchema.parse(await request.json());

    return successResponse(await signupCreator(input), "Account created. Check your inbox for the verification link.", {
      status: 201,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
