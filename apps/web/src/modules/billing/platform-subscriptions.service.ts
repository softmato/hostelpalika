import "server-only";

import { Types } from "mongoose";

import { HostelSubscriptionModel } from "@hostel/db/models/HostelSubscription";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { NATIVE_BILL_KINDS } from "@hostel/shared/plans/native-brand";
import {
  EXCLUDE_CHECKOUT_ATTEMPTS,
  SubscriptionPaymentModel,
} from "@hostel/db/models/SubscriptionPayment";

import { connectToDatabase } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import type { PlatformSubscriptionLedger } from "@/lib/billing/billing.types";
export type { PlatformInvoiceRow, PlatformPaymentRow, PlatformSubscriptionLedger } from "@/lib/billing/billing.types";

/**
 * Every plan invoice and every plan payment on the platform, in one ledger.
 *
 * ## Why this is not `/platform/payments`
 *
 * That screen is *residents paying hostels* — rent, aggregated across every
 * property, with proofs to approve. This is *hostels paying us*. The two are
 * one level apart in the same product and share not a single row: different
 * models, different merchant of record, different person chasing them. Reading
 * them on one screen would mean one of the two totals is answering a question
 * nobody asked, and the reader would have to know which.
 *
 * ## Built from our rows, always
 *
 * Nothing here calls Softmato. The list, the ordering, the totals and the
 * outstanding balances come from this database so that the platform's own view
 * of what it is owed cannot go dark because a third party did — which is
 * exactly the situation these screens were built during. The documents behind
 * each row are fetched only when somebody opens one.
 *
 * ## Both numbers on every row
 *
 * A row shows the number that is *printed* on the document a hostel holds —
 * Softmato's when they raised it, ours when we did — beside our own internal
 * reference. Support is asked about whichever one the caller is reading off
 * their copy, and showing one of the two guarantees they are holding the other.
 */




type InvoiceLean = {
  _id: Types.ObjectId;
  amount: number;
  billedTo?: { hostelName?: string; name?: string };
  currency?: string;
  cycle: string;
  dueAt?: Date | null;
  hostelId: Types.ObjectId;
  invoiceNumber: string;
  issuedAt?: Date | null;
  lifetime?: boolean;
  localInvoiceNo?: string | null;
  planName: string;
  softmatoInvoiceNo?: string | null;
  source?: string;
  status: string;
};

type PaymentLean = {
  _id: Types.ObjectId;
  amount: number;
  currency?: string;
  hostelId: Types.ObjectId;
  invoiceId: Types.ObjectId;
  localTransactionNo?: string | null;
  method: string;
  receiptNumber?: string | null;
  settledAt?: Date | null;
  softmatoProvider?: string | null;
  softmatoTransactionNo?: string | null;
  status: string;
};

function documentUrl(kind: "invoice" | "receipt", number: string): string {
  return `${siteUrl()}/api/v1/platform/subscriptions/documents/${kind}/${encodeURIComponent(number)}`;
}

export async function getPlatformSubscriptionLedger(options: {
  /** Narrows the lists (not `totals`, which stay platform-wide) to one hostel. */
  hostelId?: string;
  limit?: number;
} = {}): Promise<PlatformSubscriptionLedger> {
  await connectToDatabase();

  const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
  const scope =
    options.hostelId && Types.ObjectId.isValid(options.hostelId)
      ? { hostelId: new Types.ObjectId(options.hostelId) }
      : {};

  const [invoices, payments] = await Promise.all([
    SubscriptionInvoiceModel.find(scope)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean<InvoiceLean[]>(),
    SubscriptionPaymentModel.find({ ...scope, ...EXCLUDE_CHECKOUT_ATTEMPTS })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean<PaymentLean[]>(),
  ]);

  /*
   * Paid-per-invoice in one aggregate over the *whole* collection rather than
   * one query per row. It deliberately ignores the page limit above: a balance
   * computed from only the payments that happened to be on this page would
   * show an invoice as unpaid because its settlement was the 201st row.
   */
  const settled = await SubscriptionPaymentModel.aggregate<{
    _id: Types.ObjectId;
    total: number;
  }>([
    { $match: { status: "SETTLED" } },
    { $group: { _id: "$invoiceId", total: { $sum: "$amount" } } },
  ]);

  const paidByInvoice = new Map(
    settled.map((row) => [String(row._id), row.total]),
  );

  const invoiceById = new Map(invoices.map((row) => [String(row._id), row]));
  // A payment whose invoice is older than this page still names it (P7-27).
  const missing = payments.map((row) => row.invoiceId).filter((id) => !invoiceById.has(String(id)));

  if (missing.length > 0) {
    for (const row of await SubscriptionInvoiceModel.find({ _id: { $in: missing } }).lean<InvoiceLean[]>()) {
      invoiceById.set(String(row._id), row);
    }
  }

  const [billedAgg, collectedAgg, outstandingAgg, activePlans] =
    await Promise.all([
      SubscriptionInvoiceModel.aggregate<{ total: number }>([
        { $match: { status: { $ne: "VOID" } } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      SubscriptionPaymentModel.aggregate<{ total: number }>([
        { $match: { status: "SETTLED" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      /*
       * Outstanding is **per invoice**, not billed-minus-collected.
       *
       * The subtraction looks equivalent and is not: money collected against
       * invoices that are already `PAID` would be netted off the balance of the
       * ones that are still open, and a platform that had sold a lot last year
       * would read as owed nothing this year. So each unsettled invoice is
       * joined to its own settled payments and the shortfall summed.
       */
      SubscriptionInvoiceModel.aggregate<{ total: number }>([
        { $match: { status: { $in: ["OPEN", "PARTIAL"] } } },
        {
          $lookup: {
            as: "settled",
            foreignField: "invoiceId",
            from: SubscriptionPaymentModel.collection.name,
            localField: "_id",
            pipeline: [{ $match: { status: "SETTLED" } }],
          },
        },
        {
          $project: {
            shortfall: {
              $max: [
                0,
                { $subtract: ["$amount", { $sum: "$settled.amount" }] },
              ],
            },
          },
        },
        { $group: { _id: null, total: { $sum: "$shortfall" } } },
      ]),
      HostelSubscriptionModel.countDocuments({
        currentPeriodEnd: { $gt: new Date() },
        status: { $in: ["ACTIVE", "PAST_DUE"] },
      }),
    ]);

  const collected = collectedAgg[0]?.total ?? 0;
  const issuedByPlatform = await SubscriptionInvoiceModel.countDocuments({
    localInvoiceNo: { $type: "string" },
    softmatoInvoiceNo: null,
  });

  return {
    invoices: invoices.map((invoice) => {
      const paid = paidByInvoice.get(String(invoice._id)) ?? 0;
      const printedNumber =
        invoice.softmatoInvoiceNo ??
        invoice.localInvoiceNo ??
        invoice.invoiceNumber;

      return {
        amount: invoice.amount,
        currency: invoice.currency ?? "NPR",
        cycle: invoice.cycle,
        documentUrl: documentUrl("invoice", invoice.invoiceNumber),
        dueAt: invoice.dueAt?.toISOString() ?? null,
        hostelId: invoice.hostelId.toString(),
        hostelName:
          invoice.billedTo?.hostelName || invoice.billedTo?.name || "—",
        invoiceNumber: invoice.invoiceNumber,
        issuedAt: invoice.issuedAt?.toISOString() ?? null,
        issuedBy: invoice.softmatoInvoiceNo ? "softmato" : "platform",
        outstanding:
          invoice.status === "VOID" ? 0 : Math.max(0, invoice.amount - paid),
        paid,
        // The lifetime deal reads as such in the platform's own list.
        planName: invoice.lifetime ? `${invoice.planName} · Lifetime` : invoice.planName,
        printedNumber,
        source: invoice.source ?? "PUBLIC",
        status: invoice.status,
      };
    }),
    payments: payments.map((payment) => {
      const invoice = invoiceById.get(String(payment.invoiceId));
      const printedNumber =
        payment.softmatoTransactionNo ?? payment.localTransactionNo ?? null;

      return {
        amount: payment.amount,
        currency: payment.currency ?? "NPR",
        /*
         * Only a settled payment has a document. A pending or failed row is a
         * promise that has not been kept, and offering a download for it would
         * hand a superadmin a 404 — or, worse, imply a receipt exists for money
         * that never arrived.
         */
        documentUrl:
          payment.status === "SETTLED" && (printedNumber ?? payment.receiptNumber)
            ? documentUrl(
                "receipt",
                (printedNumber ?? payment.receiptNumber) as string,
              )
            : null,
        hostelId: payment.hostelId.toString(),
        hostelName:
          invoice?.billedTo?.hostelName || invoice?.billedTo?.name || "—",
        invoiceNumber: invoice?.invoiceNumber ?? "—",
        method: payment.method,
        paidAt: payment.settledAt?.toISOString() ?? null,
        printedNumber,
        provider: payment.softmatoProvider ?? null,
        receiptNumber: payment.receiptNumber ?? null,
        status: payment.status,
      };
    }),
    totals: {
      activePlans,
      billed: billedAgg[0]?.total ?? 0,
      collected,
      issuedByPlatform,
      outstanding: outstandingAgg[0]?.total ?? 0,
    },
  };
}

/**
 * Every hostel's plan as it stands — what it is on, its state, and when the
 * paid period, free months, trial or due date run out. The Subscriptions tab
 * joins it to the hostel list by `hostelId`.
 */
/**
 * Each hostel's newest plan invoice's shortfall — its amount less its settled
 * payments, never below zero, nothing on a void invoice — read over every
 * invoice. Subscriptions used to take it from the ledger's newest 500, so a
 * hostel that stopped paying long ago showed nothing owed. Go: `owedByHostel`.
 */
async function owedByHostel() {
  const rows = await SubscriptionInvoiceModel.aggregate<{ _id: Types.ObjectId; owed: number }>([
    { $match: { hostelId: { $type: "objectId" }, kind: { $nin: NATIVE_BILL_KINDS } } },
    { $project: { amount: 1, createdAt: 1, hostelId: 1, status: 1 } },
    // _id breaks createdAt ties, so "newest" is one invoice every time.
    { $sort: { hostelId: 1, createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: "$hostelId",
        amount: { $first: "$amount" },
        invoice: { $first: "$_id" },
        status: { $first: "$status" },
      },
    },
    {
      $lookup: {
        as: "settled",
        foreignField: "invoiceId",
        from: "subscriptionpayments",
        localField: "invoice",
        pipeline: [{ $match: { status: "SETTLED" } }, { $project: { amount: 1 } }],
      },
    },
    {
      $project: {
        owed: {
          $cond: [
            { $eq: ["$status", "VOID"] },
            0,
            { $max: [0, { $subtract: [{ $ifNull: ["$amount", 0] }, { $sum: "$settled.amount" }] }] },
          ],
        },
      },
    },
  ]);
  return new Map(rows.map((row) => [row._id.toString(), row.owed]));
}

export async function listHostelSubscriptions() {
  await connectToDatabase();

  const rows = await HostelSubscriptionModel.find({})
    .sort({ _id: 1 })
    .select("hostelId planId planName status cycle lifetime currentPeriodEnd dueBy freeUntil trialEndsAt")
    .lean<
      Array<{
        currentPeriodEnd?: Date | null;
        cycle?: string | null;
        dueBy?: Date | null;
        freeUntil?: Date | null;
        hostelId: Types.ObjectId;
        lifetime?: boolean;
        planId?: string | null;
        planName?: string | null;
        status?: string;
        trialEndsAt?: Date | null;
      }>
    >();
  const iso = (value?: Date | null) => (value ? value.toISOString() : null);
  const owedBy = await owedByHostel();

  return {
    subscriptions: rows.map((row) => ({
      currentPeriodEnd: iso(row.currentPeriodEnd),
      cycle: row.cycle ?? null,
      dueBy: iso(row.dueBy),
      freeUntil: iso(row.freeUntil),
      hostelId: row.hostelId.toString(),
      lifetime: row.lifetime === true,
      owed: owedBy.get(row.hostelId.toString()) ?? 0,
      planId: row.planId ?? null,
      planName: row.planName ?? null,
      // The schema default, which a lean read skips on a row written without it.
      status: row.status ?? "PENDING_SELECTION",
      trialEndsAt: iso(row.trialEndsAt),
    })),
  };
}
