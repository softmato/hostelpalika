import type { NextRequest } from "next/server";

import { requireResidentPrincipal } from "@/lib/api-auth";
import { handleRouteError } from "@/lib/api-response";
import { renderBillById } from "@/modules/finance/receipt.service";
import { findCurrentResident } from "@/modules/residents/resident-access";

export const runtime = "nodejs";

/** The resident's own bill as a PDF; anyone else's reads as missing. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const principal = await requireResidentPrincipal(request);
    const resident = await findCurrentResident(principal);
    const { id } = await context.params;
    const { bytes, filename } = await renderBillById(id, { residentId: resident._id });

    return new Response(bytes as BodyInit, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}.pdf"`,
        "Content-Type": "application/pdf",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
