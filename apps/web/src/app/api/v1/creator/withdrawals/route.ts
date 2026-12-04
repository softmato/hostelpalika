import type { NextRequest } from "next/server";

import { requireCreatorPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { requestCreatorWithdrawal } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

/** Asks for everything earned and not yet asked for. */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireCreatorPrincipal(request);

    return successResponse(await requestCreatorWithdrawal(principal), "Withdrawal requested", { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
