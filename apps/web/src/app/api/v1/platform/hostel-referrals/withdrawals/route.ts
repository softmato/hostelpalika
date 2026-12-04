import type { NextRequest } from "next/server";

import { requireSuperadminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { listCreatorWithdrawals } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

/** Creators' payout requests, open ones first. */
export async function GET(request: NextRequest) {
  try {
    await requireSuperadminPrincipal(request);

    return successResponse({ withdrawals: await listCreatorWithdrawals() }, "Withdrawals");
  } catch (error) {
    return handleRouteError(error);
  }
}
