import type { NextRequest } from "next/server";

import { handleRouteError, successResponse } from "@/lib/api-response";
import { withEtag } from "@/lib/etag";
import { requireHostelStaffPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { findResidentForPrincipal } from "@/modules/residents/resident.service";
import { listResidentHistory } from "@/modules/residents/resident-history";
import { residentListQuerySchema } from "@/modules/residents/resident.validation";

type RouteContext = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

/** Every change to what this hostel holds on the resident, newest first (Go history.go). */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const principal = await requireHostelStaffPrincipal(request);
    const { id } = await context.params;
    const query = residentListQuerySchema
      .pick({ hostelId: true })
      .parse(Object.fromEntries(request.nextUrl.searchParams.entries()));
    await connectToDatabase();
    const resident = await findResidentForPrincipal(id, principal, query.hostelId);
    const result = await listResidentHistory(resident);

    return withEtag(request, successResponse(result, "Resident history"));
  } catch (error) {
    return handleRouteError(error);
  }
}
