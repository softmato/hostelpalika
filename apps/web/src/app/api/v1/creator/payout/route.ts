import type { NextRequest } from "next/server";

import { requireCreatorPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { creatorPayoutSchema, saveCreatorPayout } from "@/modules/creators/creator.service";

export const runtime = "nodejs";

/** Where the creator's payouts go: eSewa, Khalti or a bank account. */
export async function PUT(request: NextRequest) {
  try {
    const principal = await requireCreatorPrincipal(request);
    const input = creatorPayoutSchema.parse(await request.json());

    return successResponse(await saveCreatorPayout(principal, input), "Payout details saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
