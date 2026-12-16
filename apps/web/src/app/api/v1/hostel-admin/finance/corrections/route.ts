import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { listCorrections } from "@/modules/finance/corrections.service";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";

export const runtime = "nodejs";

const querySchema = z.object({ hostelId: z.string().optional() });

/** Voided bills and waived fines, newest first. Anyone who sees payments reads it; only the owner undoes. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "viewPayments");
    const query = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));

    return successResponse(await listCorrections(resolveAdminHostelId(principal, query.hostelId)), "Corrections");
  } catch (error) {
    return handleRouteError(error);
  }
}
