import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";
import { floorOrderSchema, setFloorOrder } from "@/modules/hostels/hostel-rooms.service";

export const runtime = "nodejs";

/** Saves the floors in the order the owner dragged them. */
export async function PUT(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const input = floorOrderSchema.parse(await request.json());
    const hostelId = resolveAdminHostelId(principal, input.hostelId);

    return successResponse(await setFloorOrder(hostelId, input.floors, principal), "Saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
