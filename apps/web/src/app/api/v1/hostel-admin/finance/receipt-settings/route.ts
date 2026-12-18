import type { NextRequest } from "next/server";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { getReceiptSettings, receiptSettingsSchema, saveReceiptSettings } from "@/modules/finance/receipt-settings.service";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";

export const runtime = "nodejs";

/** Bills & receipts: the receipt's signer name and title. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "viewPayments");
    const hostelId = resolveAdminHostelId(principal, request.nextUrl.searchParams.get("hostelId") ?? undefined);

    return successResponse({ settings: await getReceiptSettings(hostelId) }, "Receipt settings");
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "manageFeeSchedule");
    const input = receiptSettingsSchema.parse(await request.json());
    const hostelId = resolveAdminHostelId(principal, input.hostelId);

    return successResponse({ settings: await saveReceiptSettings(hostelId, input, principal) }, "Saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
