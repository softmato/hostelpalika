import type { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { bsPeriodOf } from "@/lib/hostel-day";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { billedMoveOut, findBillableResidents } from "@/modules/finance/billing.service";
import { releaseAppliedCredit, setConcessionCredit } from "@/modules/finance/credit-balance.service";
import {
  billStart,
  computeInvoiceAmount,
  discountRent,
  type FeeScheduleRecord,
  residentPeriodBounds,
  resolveMonthlyCharge,
} from "@/modules/finance/fee-schedule.service";
import { recomputeInvoiceBalance } from "@/modules/finance/payment-event.service";
import { FeeScheduleModel } from "@hostel/db/models/FeeSchedule";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { InvoiceBalanceModel } from "@hostel/db/models/InvoiceBalance";
import { PaymentEventModel } from "@hostel/db/models/PaymentEvent";

/** What a rent change did to one resident's bill, for the admin's list and the resident's notice. */
export type RentBillChange = {
  after: number;
  before: number;
  /** Paid beyond the new total, carried to the next bill. */
  credit: number;
  due: number;
  /** A rise left off because the bill already had money on it. */
  kept: boolean;
  name: string;
  period: string;
  residentId: string;
};

type Line = {
  adjust?: string;
  amount: number;
  basis: string;
  concessionPercent?: number;
  description: string;
  feeScheduleId?: Types.ObjectId | null;
};

const RENT_BASES = new Set(["SCHEDULE", "MANUAL"]);
const sum = (lines: Line[]) => lines.reduce((total, line) => total + line.amount, 0);
const npr = (amount: number) => `Rs ${amount.toLocaleString("en-US")}`;

/**
 * Puts a from-today rent change on the bills already raised for this month and
 * later (owner, 2026-12-16).
 *
 * The bill is never rewritten: one `RENT_CHANGE` line carries the difference
 * between the new rent and the rent the bill was priced at, for the same days.
 * It is measured from the original rent line, so a second change replaces the
 * line instead of stacking on it.
 *
 * A cut reaches everybody (money already paid above the new total becomes
 * credit). A rise reaches only bills with no money on them, unless
 * `includePaid`. Special fees, move-out and written-off bills are left alone.
 */
export async function applyRentChange(input: {
  hostelId: Types.ObjectId | string;
  includePaid: boolean;
  next: FeeScheduleRecord;
  previous: FeeScheduleRecord;
  principal: ApiPrincipal;
}): Promise<RentBillChange[]> {
  await connectToDatabase();

  const month = bsPeriodOf(new Date());
  // Documents, not `.lean()`: `save()` runs the total-equals-lines check.
  const invoices = (await InvoiceModel.find({
    hostelId: input.hostelId,
    kind: "MONTHLY_RENT",
    period: { $gte: month },
    status: { $in: ["OPEN", "PARTIAL", "PAID", "OVERDUE"] },
  })) as unknown as Array<{
    _id: Types.ObjectId;
    hostelId: Types.ObjectId;
    lines: Line[];
    period: string;
    residentId: Types.ObjectId;
    save: () => Promise<unknown>;
    totalAmount: number;
  }>;

  if (invoices.length === 0) {
    return [];
  }

  const residents = new Map(
    (await findBillableResidents(input.hostelId, month, invoices.map((invoice) => invoice.residentId))).map(
      (resident) => [resident._id.toString(), resident],
    ),
  );
  const cards = new Map(
    (
      await FeeScheduleModel.find({
        _id: { $in: invoices.flatMap((invoice) => invoice.lines.map((line) => line.feeScheduleId).filter(Boolean)) },
      }).lean<FeeScheduleRecord[]>()
    ).map((card) => [card._id.toString(), card]),
  );
  const changes: RentBillChange[] = [];

  for (const invoice of invoices) {
    const resident = residents.get(invoice.residentId.toString());
    const lines = [...invoice.lines];
    const rent = lines.find((line) => RENT_BASES.has(line.basis) && !line.adjust);

    if (
      !resident ||
      !rent ||
      lines.some((line) => line.basis === "OVERRIDE" || line.adjust === "MOVE_OUT" || line.adjust === "WRITE_OFF")
    ) {
      continue;
    }

    const price = (card: FeeScheduleRecord) => {
      try {
        const charge = resolveMonthlyCharge(resident, card);

        return charge.basis === "OVERRIDE"
          ? null
          : {
              bill: computeInvoiceAmount(
                charge.amount,
                billStart(resident),
                billedMoveOut(resident, invoice.period),
                invoice.period,
                residentPeriodBounds(resident, invoice.period),
              ).amount,
              monthly: charge.amount,
            };
      } catch {
        return null; // A room type a card does not price: nothing to compare.
      }
    };
    const was = price(cards.get(rent.feeScheduleId?.toString() ?? "") ?? input.previous);
    const now = price(input.next);

    if (!was || !now) {
      continue;
    }

    const delta = now.bill - was.bill;
    const kept = lines.filter((line) => line.adjust !== "RENT_CHANGE" && !line.concessionPercent);
    const discountLine = lines.find((line) => line.concessionPercent);
    const base = sum(kept.filter((line) => RENT_BASES.has(line.basis))) + delta;
    const applied = kept.filter((line) => line.basis === "CREDIT" && !line.adjust);
    const discount = discountLine?.concessionPercent
      ? Math.min(
          base - discountRent(base, discountLine.concessionPercent),
          Math.max(base + sum(applied), 0),
        )
      : 0;
    const before = invoice.totalAmount;
    const raw = sum(kept) + delta - discount;
    // Credit the bill was already using that a cheaper rent no longer needs.
    const released = applied.length ? Math.min(Math.max(-raw, 0), -applied[0]!.amount) : 0;
    const after = raw + released;

    if (after === before && released === 0) {
      continue;
    }

    const balance = await InvoiceBalanceModel.findOne({ invoiceId: invoice._id })
      .select("settledAmount")
      .lean<{ settledAmount?: number } | null>();
    const settled = balance?.settledAmount ?? 0;
    const name = `${(resident as { firstName?: string }).firstName ?? ""} ${(resident as { lastName?: string }).lastName ?? ""}`.trim();
    const row = { before, name, period: invoice.period, residentId: invoice.residentId.toString() };

    if (
      after > before &&
      !input.includePaid &&
      (settled > 0 ||
        applied.length > 0 ||
        (await PaymentEventModel.exists({ invoiceId: invoice._id, status: "PENDING" })))
    ) {
      changes.push({ ...row, after: before, credit: 0, due: Math.max(before - settled, 0), kept: true });
      continue;
    }

    if (released > 0) {
      applied[0]!.amount += released;
    }

    if (discountLine) {
      discountLine.amount = -discount;
    }

    invoice.lines = [
      ...kept,
      ...(delta
        ? [
            {
              adjust: "RENT_CHANGE",
              amount: delta,
              basis: "SCHEDULE",
              description: `Rent changed from ${npr(was.monthly)} to ${npr(now.monthly)} a month`,
            },
          ]
        : []),
      ...(discountLine && discount > 0 ? [discountLine] : []),
    ];
    invoice.totalAmount = after;
    await invoice.save();

    // After the save: the status is derived from the new total.
    const rebuilt = await recomputeInvoiceBalance(invoice._id);
    const credit = Math.max(rebuilt.settledAmount - after, 0);

    if (released > 0) {
      await releaseAppliedCredit({
        amount: released,
        hostelId: invoice.hostelId,
        invoiceId: invoice._id,
        residentId: invoice.residentId,
      });
    }

    await setConcessionCredit({
      amount: credit,
      hostelId: invoice.hostelId,
      invoiceId: invoice._id,
      kind: "rent",
      note: "Rent changed, already paid",
      residentId: invoice.residentId,
    });

    await auditFinanceAction(input.principal, {
      action: "RENT_CHANGE_ON_BILL",
      amountAfter: after,
      amountBefore: before,
      entityId: invoice._id,
      entityType: "Invoice",
      hostelId: invoice.hostelId,
      invoiceId: invoice._id.toString(),
      reason: `Rent changed from ${npr(was.monthly)} to ${npr(now.monthly)}`,
      source: "FEE_SCHEDULE_EDITOR",
    });

    changes.push({ ...row, after, credit: credit + released, due: Math.max(after - rebuilt.settledAmount, 0), kept: false });
  }

  return changes;
}
