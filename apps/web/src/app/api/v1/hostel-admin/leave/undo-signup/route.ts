import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { undoHostelSignup } from "@/modules/hostels/hostel-leave.service";

export const runtime = "nodejs";

/** Take a mistaken sign-up back: an empty draft hostel, and the account is a plain one again. */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const hostelId = request.nextUrl.searchParams.get("hostelId") ?? undefined;

    return successResponse(await undoHostelSignup(principal, hostelId), "Sign-up undone");
  } catch (error) {
    return handleRouteError(error);
  }
}
