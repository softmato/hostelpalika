import type { NextRequest } from "next/server";

import { requireCreatorPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { creatorProfileSchema, updateCreatorProfile } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

/** Username (login and `/c/` link move with it), full name, photo. */
export async function PUT(request: NextRequest) {
  try {
    const principal = await requireCreatorPrincipal(request);
    const input = creatorProfileSchema.parse(await request.json());

    return successResponse(await updateCreatorProfile(principal, input), "Profile saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
