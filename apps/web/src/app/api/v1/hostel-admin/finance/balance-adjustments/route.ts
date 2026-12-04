import type { NextRequest } from "next/server";

import { assertPrimaryCredentialPrincipal, requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import {
  adjustBalance,
  balanceAdjustmentSchema,
  getBalanceAdjustments,
} from "@/modules/finance/balance-adjustment.service";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";

export const runtime = "nodejs";

/** The statement balance today and every owner adjustment to it. Owner only. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const hostelId = resolveAdminHostelId(principal, request.nextUrl.searchParams.get("hostelId") ?? undefined);

    return successResponse(await getBalanceAdjustments(hostelId, principal), "Balance");
  } catch (error) {
    return handleRouteError(error);
  }
}

/** Add, remove or set the balance: owner only, own login, reason and PIN on the request. */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    assertPrimaryCredentialPrincipal(principal);
    const input = balanceAdjustmentSchema.parse(await request.json());
    const hostelId = resolveAdminHostelId(principal, input.hostelId);

    return successResponse(await adjustBalance(hostelId, input, principal), "Balance adjusted");
  } catch (error) {
    return handleRouteError(error);
  }
}
