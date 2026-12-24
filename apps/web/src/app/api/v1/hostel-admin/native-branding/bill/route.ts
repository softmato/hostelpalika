import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { assertNativeOwner, raiseNativeBill } from "@/modules/native-brand/native-billing.service";

export const runtime = "nodejs";

const schema = z.object({ cycle: z.enum(["monthly", "halfYearly", "annual"]) });

/** The owner renews Native Branding, early or late, for the length they pick. */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const hostelId = principal.hostelIds?.[0];

    if (!hostelId) return errorResponse("No hostel in scope", "HOSTEL_SCOPE_REQUIRED", 403);

    await assertNativeOwner(hostelId, principal.userId);

    const { cycle } = schema.parse(await request.json());
    const bill = await raiseNativeBill(hostelId, cycle, principal.userId);

    return successResponse(
      {
        bill: {
          amount: bill.amount,
          cycle: bill.cycle,
          dueAt: bill.dueAt?.toISOString() ?? null,
          invoiceNumber: bill.invoiceNumber,
          kind: bill.kind,
          status: bill.status,
        },
      },
      "Bill ready",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
