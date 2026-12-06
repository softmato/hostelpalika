import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { connectToDatabase } from "@/lib/db";
import { cancelOpenInvoice } from "@/modules/billing/cancel-invoice.service";

export const runtime = "nodejs";

/** "Cancel this invoice" on Plan billing: voids the unpaid plan invoice the owner raised, so another plan can be bought. */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const hostelId = principal.hostelIds?.[0];

    if (!hostelId) {
      throw Object.assign(new Error("No hostel in scope."), { errorCode: "NO_HOSTEL", status: 400 });
    }

    await connectToDatabase();

    return successResponse(await cancelOpenInvoice(hostelId, principal.userId), "Invoice cancelled");
  } catch (error) {
    return handleRouteError(error);
  }
}
