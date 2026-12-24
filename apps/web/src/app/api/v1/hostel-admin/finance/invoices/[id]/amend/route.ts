import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { pinSchema } from "@/modules/auth/auth.validation";
import { confirmWithLockPin } from "@/modules/auth/lock-pin.service";
import { amendInvoice } from "@/modules/finance/amend-invoice";

export const runtime = "nodejs";

const amendSchema = z.object({
  amounts: z.array(z.number().int("Write rupees without paisa.")).min(1).max(40),
  /** The deposit was collected before HostelPalika: off the bill, kept on the resident. */
  depositCollected: z.number().int().min(0).max(10_000_000).optional(),
  pin: pinSchema,
  reason: z.string().trim().min(3).max(500),
});

/**
 * Change the amounts on a bill, with a reason and the app lock PIN. An unpaid
 * bill is voided and a corrected copy takes its place; one paid in part is changed
 * where it stands. Same capability as voiding: both undo something the hostel
 * already told a resident they owed.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const principal = await requireHostelCapability(request, "reversePayments");
    const { id } = await context.params;
    const { amounts, depositCollected, pin, reason } = amendSchema.parse(await request.json());

    await confirmWithLockPin(principal.userId, pin);

    return successResponse(
      await amendInvoice(id, { amounts, depositCollected, hostelIds: principal.hostelIds, principal, reason }),
      "Bill changed",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
