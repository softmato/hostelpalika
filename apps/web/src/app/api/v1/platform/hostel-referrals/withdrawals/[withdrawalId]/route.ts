import type { NextRequest } from "next/server";

import { requireSuperadminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { decideCreatorWithdrawal, withdrawalDecisionSchema } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ withdrawalId: string }> };

/** Paid, or turned down with a reason. */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const principal = await requireSuperadminPrincipal(request);
    const { withdrawalId } = await context.params;
    const input = withdrawalDecisionSchema.parse(await request.json());

    return successResponse(await decideCreatorWithdrawal(withdrawalId, input, principal), "Withdrawal updated");
  } catch (error) {
    return handleRouteError(error);
  }
}
