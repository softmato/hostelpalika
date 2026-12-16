import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { setResidentLeavingDay } from "@/modules/move-checklist/leaving-notice.service";

export const runtime = "nodejs";

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a day.").nullable(),
  hostelId: z.string().optional(),
});

/** Staff set, move or clear a resident's leaving day — no notice rule. `date: null` clears it. */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const principal = await requireHostelCapability(request, "registerResidents");
    const { id } = await context.params;
    const { date, hostelId } = schema.parse(await request.json());

    return successResponse(
      await setResidentLeavingDay(id, date, principal, hostelId),
      date === null ? "Leaving day cleared" : "Leaving day saved",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
