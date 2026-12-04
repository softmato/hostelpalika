import type { NextRequest } from "next/server";

import { handleRouteError, successResponse } from "@/lib/api-response";
import { withEtag } from "@/lib/etag";
import { rateLimitPublicForm } from "@/lib/rate-limit";
import { previewCreatorPage } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ username: string }> };

/** `/c/username`: the creator's coupon and what it gives. A coupon code works too. */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const limited = rateLimitPublicForm(request, { namespace: "hostel-referral-code" });

    if (limited) {
      return limited;
    }

    const { username } = await context.params;

    return withEtag(request, successResponse(await previewCreatorPage(username), "Creator"));
  } catch (error) {
    return handleRouteError(error);
  }
}
