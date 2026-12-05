import type { NextRequest } from "next/server";

import { requireSuperadminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { getSidebarUsage } from "@/modules/usage/ui-preference.service";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requireSuperadminPrincipal(request);

    return successResponse(await getSidebarUsage(), "Sidebar usage loaded");
  } catch (error) {
    return handleRouteError(error);
  }
}
