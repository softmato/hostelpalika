import "server-only";

import { Types } from "mongoose";

import { fetchInvoiceDetail } from "@/modules/billing/softmato/documents";
import { softmatoConfig } from "@/modules/billing/softmato/config";
import { invoiceIdFor, outstandingFor, SubscriptionError } from "@/modules/billing/subscription.service";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { HostelSubscriptionModel } from "@hostel/db/models/HostelSubscription";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { SubscriptionPaymentModel } from "@hostel/db/models/SubscriptionPayment";
import { addonCovered, type BilledAddon, type HeldAddon } from "@hostel/shared/plans/addons";

/** A started Softmato checkout blocks the cancel this long (Go: `checkoutQuiet`). */
const CHECKOUT_QUIET_MS = 30 * 60 * 1000;

/**
 * The owner withdraws the plan invoice they raised and never paid, so a
 * different plan can be bought. Mirrors Go's `cancelOpenInvoice`: refused when
 * money is on it, a proof is in review, a checkout started recently, Softmato
 * shows a payment, or our team raised it.
 */
export async function cancelOpenInvoice(hostelId: string, userId: string) {
  const invoice = await SubscriptionInvoiceModel.findById(await invoiceIdFor(hostelId)).lean<{
    _id: Types.ObjectId;
    addons?: BilledAddon[];
    amount: number;
    hostelId: Types.ObjectId;
    invoiceNumber: string;
    planId?: string | null;
    softmatoBalanceInvoices?: Array<{ no: string }> | null;
    softmatoInvoiceNo?: string | null;
    source?: string;
    status: string;
    subscriptionId: Types.ObjectId;
  } | null>();

  if (!invoice) throw new SubscriptionError("There is no outstanding invoice to pay.", "NO_OPEN_INVOICE", 409);
  if (invoice.source !== "PUBLIC") {
    throw new SubscriptionError("This invoice was raised by our team. Contact us to change it.", "INVOICE_NOT_CANCELLABLE", 409);
  }

  const now = new Date();

  await voidUnpaidInvoice(invoice, userId, now);

  const subscription = await HostelSubscriptionModel.findById(invoice.subscriptionId)
    .select("addons currentPeriodEnd planId status")
    .lean<{
      addons?: HeldAddon[];
      currentPeriodEnd?: Date | null;
      planId?: string | null;
      status: string;
    } | null>();

  // The add-ons on it go with it, unless they are already paid for.
  if (subscription?.addons?.length && invoice.addons?.length) {
    const billed = invoice.addons;

    await HostelSubscriptionModel.updateOne(
      { _id: invoice.subscriptionId },
      {
        $set: {
          addons: subscription.addons.map((row) =>
            billed.some((addon) => addon.slug === row.slug) && !addonCovered(row, now)
              ? { ...row, on: false }
              : row,
          ),
        },
      },
    );
  }

  if (subscription?.status === "AWAITING_PAYMENT") {
    const next =
      subscription.currentPeriodEnd && subscription.currentPeriodEnd <= now
        ? "EXPIRED"
        : subscription.planId
          ? "SELECTED"
          : "PENDING_SELECTION";

    await HostelSubscriptionModel.updateOne({ _id: invoice.subscriptionId, status: "AWAITING_PAYMENT" }, { $set: { status: next } });
  }

  await AuditLogModel.create({
    action: "SUBSCRIPTION_INVOICE_CANCELLED",
    actorId: userId,
    actorType: "USER",
    entityId: invoice._id.toString(),
    entityType: "SubscriptionInvoice",
    hostelId: invoice.hostelId,
    metadata: { amount: invoice.amount, invoiceNumber: invoice.invoiceNumber, planId: invoice.planId ?? null },
  });

  return { invoiceNumber: invoice.invoiceNumber };
}

/** Voids an open bill nobody has paid, or refuses: money may be on its way. Go: `voidUnpaid`. */
export async function voidUnpaidInvoice(
  invoice: {
    _id: Types.ObjectId;
    amount: number;
    softmatoBalanceInvoices?: Array<{ no: string }> | null;
    softmatoInvoiceNo?: string | null;
    status: string;
  },
  actorId: string | null,
  now: Date,
) {
  const { paid } = await outstandingFor(invoice);
  const partly = "Part of this invoice is already paid, so it cannot be cancelled. Pay the rest, and the plan starts.";

  if (paid > 0 || invoice.status !== "OPEN") throw new SubscriptionError(partly, "INVOICE_PARTLY_PAID", 409);

  const busy = await SubscriptionPaymentModel.exists({
    $or: [{ status: "IN_REVIEW" }, { createdAt: { $gte: new Date(now.getTime() - CHECKOUT_QUIET_MS) }, status: "PENDING" }],
    invoiceId: invoice._id,
  });

  if (busy) {
    throw new SubscriptionError(
      "A payment for this invoice was started or sent for checking. Wait for it to finish; if it did not go through, try again in 30 minutes.",
      "PAYMENT_IN_PROGRESS",
      409,
    );
  }

  if (softmatoConfig()) {
    const numbers = [invoice.softmatoInvoiceNo, ...(invoice.softmatoBalanceInvoices ?? []).map((doc) => doc.no)].filter(
      (no): no is string => Boolean(no),
    );

    for (const no of numbers) {
      const detail = await fetchInvoiceDetail(no).catch(() => {
        throw new SubscriptionError(
          "We could not confirm with our payment partner that nothing was paid. Try again in a minute.",
          "PAYMENT_CHECK_FAILED",
          503,
        );
      });

      if (detail && (detail.paid_minor > 0 || (detail.payments?.length ?? 0) > 0)) {
        throw new SubscriptionError("A payment for this invoice has reached us. Refresh the page to see it.", "INVOICE_PARTLY_PAID", 409);
      }
    }
  }

  const voided = await SubscriptionInvoiceModel.updateOne(
    { _id: invoice._id, status: "OPEN" },
    { $set: { status: "VOID", voidedAt: now, voidedBy: actorId ? new Types.ObjectId(actorId) : null } },
  );

  if (voided.matchedCount === 0) throw new SubscriptionError("There is no outstanding invoice to pay.", "NO_OPEN_INVOICE", 409);
}
