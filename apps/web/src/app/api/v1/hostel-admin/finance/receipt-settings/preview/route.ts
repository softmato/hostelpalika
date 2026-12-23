import type { NextRequest } from "next/server";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError } from "@/lib/api-response";
import { connectToDatabase } from "@/lib/db";
import { renderReceiptPdf } from "@/modules/finance/receipt-pdf";
import { documentBrand } from "@/modules/hostels/document-brand.service";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";
import { HostelModel } from "@hostel/db/models/Hostel";

export const runtime = "nodejs";

/**
 * A sample receipt for Bills & receipts. Go draws it on the hostel's letterhead
 * with the signer (`?signerName=&signerTitle=` for unsaved edits); this standby
 * receipt has no signature block, so it shows the sample only.
 */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "viewPayments");
    const hostelId = resolveAdminHostelId(principal, request.nextUrl.searchParams.get("hostelId") ?? undefined);
    await connectToDatabase();
    const hostel = await HostelModel.findById(hostelId).select("name").lean<{ name?: string } | null>();

    const bytes = await renderReceiptPdf({
      amount: 15000,
      brand: await documentBrand(hostelId, hostel?.name),
      hostelName: hostel?.name ?? "",
      issuedAt: new Date(),
      method: "Cash",
      receiptNumber: "RCP-SMP-0000-00-00001",
      residentName: "Sample Resident",
      room: "Room 101, Double Sharing",
    });

    return new Response(bytes as BodyInit, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'inline; filename="sample-receipt.pdf"',
        "Content-Type": "application/pdf",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
