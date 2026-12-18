import type { NextRequest } from "next/server";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";
import { emailInUse } from "@/modules/residents/resident.service";

export const runtime = "nodejs";

/** The register form's live check: would this email be refused (registered here, or living elsewhere)? */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "registerResidents");
    const params = request.nextUrl.searchParams;
    const hostelId = resolveAdminHostelId(principal, params.get("hostelId") ?? undefined);
    const message = await emailInUse(hostelId, params.get("email") ?? "");

    return successResponse({ message, taken: message !== null }, "Email checked");
  } catch (error) {
    return handleRouteError(error);
  }
}
