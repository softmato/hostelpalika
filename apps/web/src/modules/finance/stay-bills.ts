import type { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { hostelPeriodOf } from "@/lib/hostel-day";
import { runBillingCycle, voidInvoice } from "@/modules/finance/billing.service";
import { type BillableResident, periodBounds, stayBasis, stayNights } from "@/modules/finance/fee-schedule.service";
import { setAdjustment } from "@/modules/finance/invoice-adjust";
import { InvoiceModel } from "@hostel/db/models/Invoice";

export type StayResident = BillableResident & { hostelId: Types.ObjectId };

type StayBill = {
  _id: Types.ObjectId;
  lines: { adjust?: string; amount: number; basis: string }[];
  period: string | null;
};

/**
 * Keeps a per-day stay's bills equal to its nights × rate once the check-out day
 * moved or they checked out (docs/PLANS_BRANCHES_SHORT_STAYS.md Phase F). Call
 * after the new `moveOutDate` is saved on the resident.
 *
 * Each bill gets one `STAY` line: the nights it covers now less the nights it was
 * raised for, plus or minus, replaced on every change so it never stacks. A bill
 * left without a night is voided when nothing was paid on it, cut to nothing
 * otherwise (the money becomes credit, as with any adjustment). A stay now
 * reaching into this month is billed for it at once; later months are the 1st's.
 *
 * Go twin: `ledger.RestateStay`.
 */
export async function restateStayBills(resident: StayResident, principal: ApiPrincipal) {
  const rate = resident.dailyRate;

  if (typeof rate !== "number") return;

  await connectToDatabase();

  const bills = await InvoiceModel.find({
    hostelId: resident.hostelId,
    kind: "MONTHLY_RENT",
    residentId: resident._id,
    status: { $ne: "VOID" },
  })
    .select("lines period")
    .lean<StayBill[]>();

  for (const bill of bills) {
    if (!bill.period) continue;

    const raised = bill.lines
      .filter((line) => line.basis === "OVERRIDE" && !line.adjust)
      .reduce((sum, line) => sum + line.amount, 0);
    const stay = stayNights(resident, periodBounds(bill.period));

    if (!stay) {
      const voided = await voidInvoice(bill._id, { principal, reason: "Stay changed: no night in this month" }).then(
        () => true,
        () => false,
      );

      if (voided) continue;
    }

    await setAdjustment({
      description: stay ? `Stay changed — ${stayBasis(stay)}` : "Stay changed — no night this month",
      invoiceId: bill._id,
      kind: "STAY",
      principal,
      takeOff: raised - (stay ? rate * stay.nights : 0),
    });

    if (stay) {
      await InvoiceModel.updateOne({ _id: bill._id }, { $set: { coversFrom: stay.from, coversTo: stay.to } });
    }
  }

  const thisMonth = hostelPeriodOf(new Date());

  if (!bills.some((bill) => bill.period === thisMonth)) {
    // Idempotent: a month already billed, or with no night in it, is skipped.
    await runBillingCycle({ hostelId: resident.hostelId, period: thisMonth, residentIds: [resident._id] }, principal).catch(
      () => null,
    );
  }
}
