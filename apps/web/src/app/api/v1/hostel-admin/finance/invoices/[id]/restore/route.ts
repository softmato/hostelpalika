import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { restoreInvoice } from "@/modules/finance/billing.service";
import { confirmOwnerPassword } from "@/modules/finance/confirm-password";

export const runtime = "nodejs";

const schema = z.object({ password: z.string().min(1, "Type your password.").max(256) });

/** Undo a void: owner only, with their password. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const { id } = await context.params;
    const { password } = schema.parse(await request.json());

    await confirmOwnerPassword(principal, password);

    return successResponse(await restoreInvoice(id, { hostelIds: principal.hostelIds, principal }), "Bill restored");
  } catch (error) {
    return handleRouteError(error);
  }
}
