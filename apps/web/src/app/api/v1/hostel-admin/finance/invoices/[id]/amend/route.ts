import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { amendInvoice } from "@/modules/finance/amend-invoice";

export const runtime = "nodejs";

const amendSchema = z.object({
  amounts: z.array(z.number().int("Write rupees without paisa.")).min(1).max(40),
  /** The deposit was collected before HostelPalika: off the bill, kept on the resident. */
  depositCollected: z.number().int().min(0).max(10_000_000).optional(),
  reason: z.string().trim().min(3).max(500),
});

/**
 * Change the amounts on an unpaid bill, with a reason. The old bill is voided
 * and a corrected copy takes its place; both stay on record. Same capability as
 * voiding: both undo something the hostel already told a resident they owed.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const principal = await requireHostelCapability(request, "reversePayments");
    const { id } = await context.params;
    const { amounts, depositCollected, reason } = amendSchema.parse(await request.json());

    return successResponse(
      await amendInvoice(id, { amounts, depositCollected, hostelIds: principal.hostelIds, principal, reason }),
      "Bill changed",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
