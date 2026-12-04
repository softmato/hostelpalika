import type { NextRequest } from "next/server";

import { requireCreatorPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { getCreatorDashboard } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const principal = await requireCreatorPrincipal(request);

    return successResponse(await getCreatorDashboard(principal), "Creator");
  } catch (error) {
    return handleRouteError(error);
  }
}
