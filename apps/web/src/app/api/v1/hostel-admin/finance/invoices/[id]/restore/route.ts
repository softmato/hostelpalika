import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { restoreInvoice } from "@/modules/finance/billing.service";
import { pinSchema } from "@/modules/auth/auth.validation";
import { confirmWithLockPin } from "@/modules/auth/lock-pin.service";

export const runtime = "nodejs";

const schema = z.object({ pin: pinSchema });

/** Undo a void: owner only, with their app lock PIN. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const { id } = await context.params;
    const { pin } = schema.parse(await request.json());

    await confirmWithLockPin(principal.userId, pin);

    return successResponse(await restoreInvoice(id, { hostelIds: principal.hostelIds, principal }), "Bill restored");
  } catch (error) {
    return handleRouteError(error);
  }
}
