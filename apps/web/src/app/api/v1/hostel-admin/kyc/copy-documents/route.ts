import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { copyHostelKycDocuments } from "@/modules/hostels/hostel-kyc.service";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";

export const runtime = "nodejs";

const copySchema = z.object({ fromHostelId: z.string().trim().min(1), kind: z.enum(["OWNER_ID", "PAN_VAT"]) });

/** Attaches another of the owner's hostels' Owner ID or PAN / VAT to this one. */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const input = copySchema.parse(await request.json());
    const hostelId = resolveAdminHostelId(principal, undefined);

    return successResponse(
      { kyc: await copyHostelKycDocuments(String(hostelId), input.fromHostelId, input.kind === "PAN_VAT", principal) },
      "Document copied",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
