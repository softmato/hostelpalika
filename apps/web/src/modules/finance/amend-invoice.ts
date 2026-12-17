import { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { FinanceServiceError } from "@/modules/finance/finance.errors";
import { notifyResident } from "@/modules/finance/finance-notify";
import { allocateReferenceCode } from "@/modules/finance/reference-sequence.service";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { KhataEntryModel } from "@hostel/db/models/KhataEntry";
import { PaymentEventModel } from "@hostel/db/models/PaymentEvent";
import { ResidentModel } from "@hostel/db/models/Resident";

/** The joining bill's deposit line, as both intakes write it. */
export const DEPOSIT_LINE = "Security deposit";

/** Changed elsewhere: a fine is waived, khata and credits are their own records. */
const LOCKED_BASIS = new Set(["CREDIT", "FINE", "KHATA"]);

type Line = { amount: number; basis?: string; feeScheduleId?: unknown } & Record<string, unknown>;

/**
 * Changes the amounts on an unpaid bill, keeping both bills on record: the old
 * one is voided with the reason ("Changed: …") and a copy with the new amounts
 * takes its place, pointing back at it. A line set to 0 leaves the bill; every
 * line at 0 just voids it. `amounts` is one figure per line, in line order.
 *
 * Only a bill with no month (joining charges) is edited (owner, 2026-12-16):
 * rent follows the resident's rate and is voided, not edited. The resident's
 * deposit follows its line; `depositCollected` takes the deposit off the bill
 * and keeps that amount on the resident as collected before HostelPalika.
 * Mirrors the Go `AmendInvoice`.
 */
export async function amendInvoice(
  invoiceId: string,
  options: {
    amounts: number[];
    depositCollected?: number;
    hostelIds: string[];
    principal: ApiPrincipal;
    reason: string;
  },
): Promise<{ invoiceId: string; replacedById: string | null; totalAmount: number }> {
  await connectToDatabase();

  const reason = options.reason.trim();

  if (reason.length < 3) {
    throw new FinanceServiceError("Changing a bill needs a reason.", "AMOUNT_OUT_OF_BOUNDS");
  }

  if (!Types.ObjectId.isValid(invoiceId)) {
    throw new FinanceServiceError("Invoice was not found.", "INVOICE_NOT_FOUND");
  }

  const invoice = await InvoiceModel.findOne({ _id: invoiceId, hostelId: { $in: options.hostelIds } }).lean<
    Record<string, unknown> & {
      _id: Types.ObjectId;
      hostelId: Types.ObjectId;
      lines: Line[];
      period?: string | null;
      residentId: Types.ObjectId;
      status: string;
      totalAmount: number;
    }
  >();

  if (!invoice) throw new FinanceServiceError("Invoice was not found.", "INVOICE_NOT_FOUND");

  if (invoice.status === "VOID") {
    throw new FinanceServiceError("This bill is already cancelled.", "INVOICE_NOT_OPEN");
  }

  if (invoice.period) {
    throw new FinanceServiceError(
      "A month's rent is not edited. Change the resident's rent, or void the bill.",
      "AMOUNT_OUT_OF_BOUNDS",
    );
  }

  if (options.amounts.length !== invoice.lines.length) {
    throw new FinanceServiceError("Send one amount for every line on the bill.", "AMOUNT_OUT_OF_BOUNDS");
  }

  const deposit = invoice.lines.findIndex((line) => line.description === DEPOSIT_LINE);
  const collected = options.depositCollected;

  if (collected !== undefined) {
    if (deposit < 0) throw new FinanceServiceError("This bill has no deposit.", "AMOUNT_OUT_OF_BOUNDS");
    if (!Number.isInteger(collected) || collected < 0 || collected > 10_000_000) {
      throw new FinanceServiceError("Write the deposit in whole rupees, 0 or more.", "AMOUNT_OUT_OF_BOUNDS");
    }
    options.amounts[deposit] = 0;
  }

  let changed = false;
  let total = 0;
  const lines: Line[] = [];

  invoice.lines.forEach((line, index) => {
    const next = options.amounts[index]!;

    if (next !== line.amount) {
      if (LOCKED_BASIS.has(line.basis ?? "")) {
        throw new FinanceServiceError("A fine, khata or credit line cannot be changed here.", "AMOUNT_OUT_OF_BOUNDS");
      }

      if (!Number.isInteger(next) || next < 0 || next > 10_000_000) {
        throw new FinanceServiceError("Write each amount in whole rupees, 0 or more.", "AMOUNT_OUT_OF_BOUNDS");
      }

      changed = true;
    }

    if (next === 0) return;

    const { feeScheduleId, ...rest } = line;

    lines.push(
      next === line.amount ? line : { ...rest, amount: next, basis: "MANUAL" },
    );
    void feeScheduleId;
    total += next;
  });

  if (!changed) throw new FinanceServiceError("Nothing on the bill was changed.", "AMOUNT_OUT_OF_BOUNDS");
  if (total < 0) throw new FinanceServiceError("The bill cannot come to less than 0.", "AMOUNT_OUT_OF_BOUNDS");

  const settled = await PaymentEventModel.countDocuments({ invoiceId: invoice._id, status: "SETTLED" });

  if (settled > 0) {
    throw new FinanceServiceError(
      "This bill has settled payments. Reverse them before changing it.",
      "INVOICE_HAS_SETTLED_PAYMENTS",
    );
  }

  const now = new Date();
  const replacement = total > 0 ? new Types.ObjectId() : null;
  const voided = await InvoiceModel.updateOne(
    { _id: invoice._id, status: { $ne: "VOID" } },
    {
      $set: {
        ...(replacement ? { amendedToId: replacement } : {}),
        status: "VOID",
        updatedBy: options.principal.userId,
        voidReason: `Changed: ${reason}`,
        voidedAt: now,
        voidedBy: options.principal.userId,
        voidedKhataIds: [],
      },
    },
  );

  if (voided.modifiedCount === 0) {
    throw new FinanceServiceError("This bill was changed by someone else. Open it again.", "INVOICE_NOT_OPEN");
  }

  if (replacement) {
    const {
      _id,
      __v,
      amendedFromId,
      amendedToId,
      createdAt,
      dunning,
      referenceCode,
      status,
      updatedAt,
      updatedBy,
      voidReason,
      voidedAt,
      voidedBy,
      voidedKhataIds,
      ...kept
    } = invoice;

    void [_id, __v, amendedFromId, amendedToId, createdAt, dunning, referenceCode, status, updatedAt, updatedBy];
    void [voidReason, voidedAt, voidedBy, voidedKhataIds];

    await InvoiceModel.create({
      ...kept,
      _id: replacement,
      amendedFromId: invoice._id,
      lines,
      referenceCode: await allocateReferenceCode(invoice.hostelId, null),
      status: "OPEN",
      totalAmount: total,
      updatedBy: options.principal.userId,
    });
    await KhataEntryModel.updateMany({ invoiceId: invoice._id }, { $set: { invoiceId: replacement } });
  } else {
    await KhataEntryModel.updateMany({ invoiceId: invoice._id }, { $set: { invoiceId: null } });
  }

  // The resident's deposit follows the bill: collected before, or what is billed now.
  if (deposit >= 0 && (collected !== undefined || options.amounts[deposit] !== invoice.lines[deposit]!.amount)) {
    const held = collected ?? options.amounts[deposit]!;

    await ResidentModel.updateOne({ _id: invoice.residentId, hostelId: invoice.hostelId }, { $set: { depositAmount: held } });

    if (collected !== undefined) {
      await auditFinanceAction(options.principal, {
        action: "RESIDENT_DEPOSIT_RECORDED",
        amountBefore: invoice.lines[deposit]!.amount,
        amountAfter: held,
        entityId: invoice.residentId,
        entityType: "Resident",
        hostelId: invoice.hostelId,
        invoiceId: invoice._id.toString(),
        reason: `Collected before HostelPalika — taken off the bill. ${reason}`,
        source: "INVOICE_AMEND",
      });
    }
  }

  await auditFinanceAction(options.principal, {
    action: "INVOICE_AMENDED",
    amountAfter: total,
    amountBefore: invoice.totalAmount,
    entityId: invoice._id,
    entityType: "Invoice",
    hostelId: invoice.hostelId,
    invoiceId: invoice._id.toString(),
    reason,
    source: "INVOICE_AMEND",
  });

  await notifyResident({
    body:
      total === 0
        ? `Your bill of Rs ${invoice.totalAmount.toLocaleString("en-US")} was cancelled. ${reason}`
        : `Your bill of Rs ${invoice.totalAmount.toLocaleString("en-US")} is now Rs ${total.toLocaleString("en-US")}. ${reason}`,
    data: { invoiceId: invoice._id.toString(), type: "INVOICE_VOIDED" },
    hostelId: invoice.hostelId,
    residentId: invoice.residentId,
    title: "Bill changed",
  });

  return { invoiceId: invoice._id.toString(), replacedById: replacement?.toString() ?? null, totalAmount: total };
}
