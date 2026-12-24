import { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import {
  documentDownloadUrl,
  issueInvoiceDocument,
  type EnsureInvoiceInput,
} from "@/modules/billing/billing-gateway";
import { isSoftmatoDown } from "@/modules/billing/softmato/client";
import { rememberTask } from "@/modules/billing/softmato/outage";
import { servicePeriod } from "@/modules/billing/softmato/invoice";
import { buildPresentation } from "@/modules/billing/softmato/presentation";
import { assertBranchesFit, billingHostelId, planPaymentsOnly } from "@/modules/billing/billing-hostel";
import { freeMonthOf } from "@/modules/billing/free-months";
import {
  getLifetimeAvailability,
  LIFETIME_PERIOD_END,
} from "@/modules/billing/lifetime";
import { onInvoiceIssued } from "@/modules/hostels/hostel-registration.events";
import { getOperationsConfig } from "@/modules/platform-config/operations-config";
import { getSiteConfigSection } from "@/modules/platform-config/site-config.service";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { couponPrice } from "@/modules/hostel-referrals/hostel-referral.rules";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelReferralModel } from "@hostel/db/models/HostelReferral";
import { HostelSubscriptionModel } from "@hostel/db/models/HostelSubscription";
import { ReceiptCounterModel } from "@hostel/db/models/ReceiptCounter";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { SubscriptionPaymentModel } from "@hostel/db/models/SubscriptionPayment";
import { currentBsPeriod, hostelDayEnd } from "@hostel/shared/calendar/bs";
import {
  planRank,
  cycleForMonths,
  cycleMonths,
  cycleTotal,
  getPlan,
  monthsLabel,
  monthsTotal,
  sellingCatalog,
} from "@hostel/shared/plans/catalog";
import {
  addonLines,
  addonsTotal,
  invoiceLines,
  nameWithAddons,
  type BilledAddon,
  type HeldAddon,
} from "@hostel/shared/plans/addons";
import type { BillingCycle } from "@hostel/shared/plans/catalog";
import { NOT_PLAN_BILL_KINDS } from "@hostel/shared/plans/native-brand";

/**
 * The plan lifecycle: choose, be invoiced, pay, go live.
 *
 * ## The one rule that shapes everything here
 *
 * **What a hostel still owes is never stored.** It is the invoice amount minus
 * the settled payments against it, computed on every read by `outstandingFor`.
 * `Invoice` one level down explains why at length and this follows it: a stored
 * balance is a number two writers can disagree about, and the disagreement is
 * silent until somebody is published for free or billed twice.
 *
 * ## Two desks, one ledger
 *
 * The public and team flows differ in exactly two places, and both are here
 * rather than scattered:
 *
 * - **when the invoice is raised** — public on *Pay now*, team when the agent
 *   moves past the plan step;
 * - **what an unpaid balance means** — a public hostel stays unpublished until
 *   it clears; a team-filed hostel publishes anyway and carries a due, because
 *   our own staff stood in the building and checked it.
 *
 * Everything else — numbering, documents, receipts, activation arithmetic — is
 * one path with no branch in it.
 */

/** A hostel whose KYC was never sent: the plan waits on it, the trial does not. */
export const NOT_VERIFIED_SEND_KYC =
  "Send your hostel KYC first. Once our team approves it you can buy a plan — until then, explore everything on your free trial.";

export class SubscriptionError extends Error {
  constructor(
    message: string,
    public errorCode = "SUBSCRIPTION_ERROR",
    public status = 400,
  ) {
    super(message);
    this.name = "SubscriptionError";
  }
}

export type SubscriptionRecord = {
  _id: Types.ObjectId;
  activatedAt?: Date | null;
  /** Services bought on top of the plan. See the model. */
  addons?: HeldAddon[];
  agentId?: Types.ObjectId | null;
  currency?: string;
  currentPeriodEnd?: Date | null;
  cycle?: BillingCycle | null;
  cycleMonths?: number | null;
  cycleTotal?: number | null;
  dueBy?: Date | null;
  freeMonths?: number | null;
  freeUntil?: Date | null;
  hostelId: Types.ObjectId;
  /** The chosen plan is the lifetime deal. See the model. */
  lifetime?: boolean;
  /** When the lifetime payment settled; null until then. */
  lifetimeSince?: Date | null;
  monthlyRate?: number | null;
  planId?: string | null;
  planName?: string | null;
  selectedAt?: Date | null;
  source?: "PUBLIC" | "TEAM";
  status: string;
  trialDays?: number | null;
  trialEndsAt?: Date | null;
};

export type InvoiceRecord = {
  _id: Types.ObjectId;
  /** Add-ons billed here; already inside `amount` and named in `planName`. */
  addons?: BilledAddon[];
  amount: number;
  /** A creator coupon's percent came off `listAmount`; `amount` is what is owed. */
  coupon?: { code: string; listAmount: number; percent: number } | null;
  /** Only `PLAN` buys time on the plan. Absent on invoices older than the field: `PLAN`. */
  kind?: "PLAN" | "SETUP_FEE" | "ADDON" | "NATIVE_SETUP" | "NATIVE";
  /** Pays for the plan for life. See the model. */
  lifetime?: boolean;
  billedTo?: { email?: string; hostelName?: string; name?: string } | null;
  createdAt?: Date;
  currency?: string;
  cycle: BillingCycle;
  cycleMonths: number;
  documentUrl?: string | null;
  dueAt?: Date | null;
  hostelId: Types.ObjectId;
  invoiceNumber: string;
  issuedAt?: Date;
  /** Our own statutory number, when Softmato could not raise theirs. */
  localInvoiceNo?: string | null;
  localIssuedAt?: Date | null;
  /** The period it pays for, fixed at issue. Null on older invoices. */
  periodEnd?: Date | null;
  periodStart?: Date | null;
  planId: string;
  planName: string;
  softmatoInvoiceId?: string | null;
  softmatoInvoiceNo?: string | null;
  /** Documents for the balance alone. See the model. */
  softmatoBalanceInvoices?: { amount: number; id: string; no: string }[];
  source?: "PUBLIC" | "TEAM";
  status: string;
  subscriptionId: Types.ObjectId;
};

type PaymentRecord = {
  _id: Types.ObjectId;
  amount: number;
  collectedBy?: Types.ObjectId | null;
  createdAt?: Date;
  gatewayReference?: string | null;
  invoiceId: Types.ObjectId;
  isMocked?: boolean;
  method: string;
  receiptIssuedAt?: Date | null;
  receiptNumber?: string | null;
  settledAt?: Date | null;
  status: string;
};

/* ── Numbering ─────────────────────────────────────────────────────────── */

/**
 * `SUB-0001-4F2A` / `SRC-0001-4F2A`.
 *
 * Per hostel and for its lifetime, not per month: a plan document is quoted
 * back years later, and a per-period sequence would reissue the same number
 * every January. The hostel suffix keeps it unique platform-wide without a
 * global counter — which, as `ReceiptCounter` notes, would leak the platform's
 * total volume to anyone who read two of their own numbers.
 */
export async function allocateNumber(
  hostelId: Types.ObjectId,
  kind: "SUBSCRIPTION_INVOICE" | "SUBSCRIPTION_RECEIPT",
) {
  const counter = await ReceiptCounterModel.findOneAndUpdate(
    { hostelId, kind, period: "LIFETIME" },
    { $inc: { sequence: 1 } },
    { new: true, setDefaultsOnInsert: true, upsert: true },
  ).lean<{ sequence: number } | null>();

  const sequence = String(counter?.sequence ?? 1).padStart(4, "0");
  const prefix = kind === "SUBSCRIPTION_INVOICE" ? "SUB" : "SRC";

  return `${prefix}-${sequence}-${hostelId.toString().slice(-4).toUpperCase()}`;
}

/* ── Plan resolution ───────────────────────────────────────────────────── */

/**
 * Prices a plan from the **live catalogue**, once, at the moment of choosing.
 *
 * Everything it returns is then snapshotted onto the subscription and the
 * invoice, and never re-derived. A superadmin may reprice or delete a tier
 * tomorrow, and neither an agreement already struck nor a document already sent
 * may change underneath it.
 */
export async function pricePlan(
  planId: string,
  cycle: BillingCycle,
  /** Any count 1–12 instead of the cycle's own length, priced by `monthsTotal`. */
  months?: number,
) {
  // The catalogue as it is sold today, not as it is stored: a running event is
  // the price the cards quote, so it has to be the price the invoice carries.
  // Snapshotting happens immediately after, so the offer survives the event
  // ending — an agreement struck during it is not repriced when it stops.
  const catalog = sellingCatalog(await getSiteConfigSection("plans"), currentBsPeriod());
  const plan = getPlan(catalog, planId);

  if (!plan) {
    throw new SubscriptionError(
      "That plan is no longer available. Choose another one.",
      "PLAN_NOT_FOUND",
      404,
    );
  }

  const bought = months ?? cycleMonths(cycle);
  const total = months ? monthsTotal(plan, months) : cycleTotal(plan, cycle);

  if (total <= 0) {
    throw new SubscriptionError(
      "That plan has no price set, so it cannot be invoiced. Ask the platform team to price it.",
      "PLAN_NOT_PRICED",
      409,
    );
  }

  return {
    cycle: months ? cycleForMonths(months) : cycle,
    cycleMonths: bought,
    cycleTotal: total,
    // Plans no longer carry free months (docs/QUICK_SIGNUP_KYC_TRIAL.md): a new
    // hostel starts on the trial instead. Subscriptions snapshotted with free
    // months before then keep them.
    freeMonths: 0,
    monthlyRate: plan.monthly,
    planId: plan.id,
    planName: plan.name,
  };
}

/**
 * Prices the lifetime deal on a tier, once, at the moment of choosing — the
 * same snapshot rule as `pricePlan`, plus the deal's own two gates: its window
 * is open today, and the tier still has a seat.
 *
 * The seat is checked here and not held: it is taken when the payment
 * settles (`lifetimeSince`). A payment that lands after the last seat went is
 * still honoured — the money is in — which can sell a tier one over in a
 * photo finish, and that is the right way round to be wrong.
 *
 * The cycle fields are written because the subscription and invoice schemas
 * need them, never read: a lifetime plan has no cycle.
 */
export async function priceLifetime(
  planId: string,
  /**
   * `false` when the money is already in (a team agent's online payment taken
   * before publish): the window or the last seat closing in between must not
   * refuse a hostel that has paid. The offer itself still has to exist.
   */
  options: { gate?: boolean } = {},
) {
  const gate = options.gate ?? true;
  const availability = await getLifetimeAvailability();

  if (gate && availability.window !== "open") {
    throw new SubscriptionError(
      availability.window === "upcoming"
        ? "The lifetime deal has not opened yet."
        : "The lifetime deal is closed. Choose a regular plan instead.",
      "LIFETIME_CLOSED",
      409,
    );
  }

  const offer = availability.offers.find((entry) => entry.planId === planId);

  if (!offer) {
    throw new SubscriptionError(
      "That plan has no lifetime offer. Choose another one.",
      "LIFETIME_NOT_OFFERED",
      404,
    );
  }

  if (gate && offer.left <= 0) {
    throw new SubscriptionError(
      `All ${offer.seats} lifetime seats on ${offer.planName} are taken.`,
      "LIFETIME_SOLD_OUT",
      409,
    );
  }

  return {
    cycle: "annual" as BillingCycle,
    cycleMonths: 12,
    cycleTotal: offer.price,
    freeMonths: 0,
    lifetime: true as const,
    monthlyRate: offer.monthly,
    planId: offer.planId,
    planName: offer.planName,
  };
}

/** A lifetime invoice's period: from the day it is raised, for life. */
export function lifetimePeriod(from: Date) {
  return { endsAt: LIFETIME_PERIOD_END, startsAt: new Date(from) };
}

/** Refuses anything that would sell more time to a hostel that already has it for life. */
function assertNotLifetime(subscription: Pick<SubscriptionRecord, "lifetimeSince">) {
  if (subscription.lifetimeSince) {
    throw new SubscriptionError(
      "This hostel is on a lifetime plan. There is nothing to renew or change.",
      "LIFETIME_PLAN",
      409,
    );
  }
}

/* ── Reading state ─────────────────────────────────────────────────────── */

/** The live invoice for a subscription, if one is outstanding: the plan's, or an add-on's. Never Native Branding's. */
export async function findOpenInvoice(subscriptionId: Types.ObjectId) {
  return SubscriptionInvoiceModel.findOne({
    kind: { $nin: NOT_PLAN_BILL_KINDS },
    status: { $in: ["OPEN", "PARTIAL"] },
    subscriptionId,
  })
    .sort({ createdAt: -1 })
    .lean<InvoiceRecord | null>();
}

/**
 * What is still owed on an invoice.
 *
 * Only `SETTLED` rows count. A `PENDING` QR payment is a promise being waited
 * on, and letting one reduce the balance would publish a hostel on the strength
 * of a scan that never completed.
 */
export async function outstandingFor(invoice: {
  _id: Types.ObjectId;
  amount: number;
}) {
  const settled = await SubscriptionPaymentModel.aggregate<{ total: number }>([
    { $match: { invoiceId: invoice._id, status: "SETTLED" } },
    { $group: { _id: null, total: { $sum: "$amount" } } },
  ]);

  const paid = settled[0]?.total ?? 0;

  return { outstanding: Math.max(0, invoice.amount - paid), paid };
}

/* ── Deadlines ─────────────────────────────────────────────────────────── */

/**
 * The last instant of the Nepal calendar day `graceDays` after `from`.
 *
 * A due is a **day**, not a timestamp. "Pay by Bhadra 28" means all of Bhadra
 * 28, so the deadline is the final millisecond of that day in Kathmandu — not
 * the wall-clock minute the invoice happened to be raised at, which would make
 * a hostel added at 3 pm overdue at 3 pm three days later while every screen
 * still said "due today".
 *
 * Counted from the day the invoice was raised, which for a team registration is
 * the day the hostel was added: added on Bhadra 25 with a 3-day grace means due
 * by the end of Bhadra 28.
 */
export function graceDeadline(from: Date, graceDays: number): Date {
  return hostelDayEnd(from, graceDays);
}

/* ── The plan's period ─────────────────────────────────────────────────── */

/**
 * Starts the plan running on the period an invoice pays for.
 *
 * Called at the two moments a hostel goes live, which are the two moments its
 * plan starts:
 *
 * - a **team** registration, the instant the agent files it — published before
 *   paid, so the plan runs from that day and "days left" counts down from it;
 * - a settlement **in full** — a public hostel goes live on paying, and a
 *   renewal extends the period already running.
 *
 * Idempotent on the invoice. When the running period already reaches the
 * invoice's `periodEnd`, the team registration started it, and paying the
 * balance off must not start the same month again from a later day.
 *
 * `activatedAt` is the start of the stretch now running: kept when a period is
 * being extended, so the span from it to `currentPeriodEnd` is what has been
 * bought, and set afresh when nothing was running.
 */
export async function startPlanPeriod(
  invoice: Pick<InvoiceRecord, "cycleMonths" | "periodEnd" | "subscriptionId">,
  from: Date = new Date(),
) {
  const subscription = await HostelSubscriptionModel.findById(
    invoice.subscriptionId,
  ).lean<Pick<SubscriptionRecord, "_id" | "activatedAt" | "currentPeriodEnd"> | null>();

  if (!subscription) {
    return null;
  }

  const runningEnd = subscription.currentPeriodEnd ?? null;

  if (
    runningEnd &&
    invoice.periodEnd &&
    runningEnd.getTime() >= invoice.periodEnd.getTime()
  ) {
    return {
      activatedAt: subscription.activatedAt ?? null,
      currentPeriodEnd: runningEnd,
    };
  }

  const period = servicePeriod(invoice.cycleMonths || 1, runningEnd, from);
  const extending = Boolean(runningEnd && runningEnd.getTime() > from.getTime());
  const activatedAt =
    extending && subscription.activatedAt ? subscription.activatedAt : period.startsAt;

  await HostelSubscriptionModel.updateOne(
    { _id: subscription._id },
    { $set: { activatedAt, currentPeriodEnd: period.endsAt } },
  );

  return { activatedAt, currentPeriodEnd: period.endsAt };
}

export async function getOrCreateSubscription(
  hostelId: string | Types.ObjectId,
  seed: { agentId?: string | null; source?: "PUBLIC" | "TEAM" } = {},
) {
  await connectToDatabase();

  // A branch has no subscription of its own: its main hostel's is the one.
  const objectId = await billingHostelId(hostelId);

  const find = () =>
    HostelSubscriptionModel.findOne({ hostelId: objectId }).lean<SubscriptionRecord | null>();
  const existing = await find();

  if (existing) {
    return existing;
  }

  try {
    const created = await HostelSubscriptionModel.create({
      agentId: seed.agentId ?? null,
      hostelId: objectId,
      source: seed.source ?? "PUBLIC",
      status: "PENDING_SELECTION",
    });

    return created.toObject() as SubscriptionRecord;
  } catch (error) {
    // A second tap made it a moment ago (MV-17).
    const made = (error as { code?: number }).code === 11000 ? await find() : null;

    if (!made) throw error;
    return made;
  }
}

/**
 * Everything the progress page and the due banner need, in one read.
 *
 * Returned as plain facts rather than rendered sentences — the page decides how
 * to word "you owe 4,900", and the app words it differently on a smaller
 * screen. `canPayNow` is the one computed judgement, and it lives here because
 * it is the rule the whole public flow turns on and must not be re-derived by
 * each surface that asks.
 */
export async function getSubscriptionState(hostelId: string) {
  await connectToDatabase();

  // A branch reads its main hostel's plan.
  const objectId = await billingHostelId(hostelId);
  const subscription = await HostelSubscriptionModel.findOne({
    hostelId: objectId,
  }).lean<SubscriptionRecord | null>();

  if (!subscription) {
    return null;
  }

  const invoice = await findOpenInvoice(subscription._id);
  const latestInvoice =
    invoice ??
    (await SubscriptionInvoiceModel.findOne({
      kind: { $nin: NOT_PLAN_BILL_KINDS },
      subscriptionId: subscription._id,
    })
      .sort({ createdAt: -1 })
      .lean<InvoiceRecord | null>());

  const balance = latestInvoice
    ? await outstandingFor(latestInvoice)
    : { outstanding: 0, paid: 0 };

  const payments = await SubscriptionPaymentModel.find({
    subscriptionId: subscription._id,
    ...(await planPaymentsOnly(objectId)),
  })
    .sort({ createdAt: -1 })
    .lean<PaymentRecord[]>();

  const hostel = await HostelModel.findById(objectId)
    .select("verificationStatus status name")
    .lean<{ name?: string; status?: string; verificationStatus?: string } | null>();

  const verified = hostel?.verificationStatus === "VERIFIED";
  const planChosen = Boolean(subscription.planId);
  const freeMonthNow = freeMonthOf(subscription);

  return {
    /**
     * The gate the whole public flow turns on: **verified and a plan chosen**.
     *
     * Choosing early is allowed on purpose, so this cannot simply mean "has a
     * plan" — and verification alone is not enough either, because there would
     * be nothing to raise an invoice for.
     */
    canPayNow: verified && planChosen && subscription.status !== "ACTIVE",
    hostelName: hostel?.name ?? "",
    hostelStatus: hostel?.status ?? "",
    invoice: latestInvoice
      ? {
          amount: latestInvoice.amount,
          cycle: latestInvoice.cycle,
          documentUrl: latestInvoice.documentUrl ?? null,
          dueAt: latestInvoice.dueAt?.toISOString() ?? null,
          id: latestInvoice._id.toString(),
          invoiceNumber: latestInvoice.invoiceNumber,
          issuedAt: latestInvoice.issuedAt?.toISOString() ?? null,
          planName: latestInvoice.planName,
          status: latestInvoice.status,
        }
      : null,
    outstanding: balance.outstanding,
    paid: balance.paid,
    payments: payments.map((payment) => ({
      amount: payment.amount,
      id: payment._id.toString(),
      isMocked: Boolean(payment.isMocked),
      method: payment.method,
      receiptNumber: payment.receiptNumber ?? null,
      settledAt: payment.settledAt?.toISOString() ?? null,
      status: payment.status,
    })),
    planChosen,
    subscription: {
      activatedAt: subscription.activatedAt?.toISOString() ?? null,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      cycle: subscription.cycle ?? null,
      cycleTotal: subscription.cycleTotal ?? null,
      dueBy: subscription.dueBy?.toISOString() ?? null,
      freeMonths: subscription.freeMonths ?? null,
      freeUntil: subscription.freeUntil?.toISOString() ?? null,
      /** The free month running today, or null — see `freeMonthOf`. */
      freeMonthNow: freeMonthNow
        ? { ...freeMonthNow, endsAt: freeMonthNow.endsAt.toISOString() }
        : null,
      id: subscription._id.toString(),
      /** The chosen plan is the lifetime deal. */
      lifetime: Boolean(subscription.lifetime),
      /** Paid for life since; null until the lifetime payment settles. */
      lifetimeSince: subscription.lifetimeSince?.toISOString() ?? null,
      planId: subscription.planId ?? null,
      planName: subscription.planName ?? null,
      source: subscription.source ?? "PUBLIC",
      status: subscription.status,
      /** The free trial (docs/QUICK_SIGNUP_KYC_TRIAL.md); null on hostels from before it. */
      trialDays: subscription.trialDays ?? null,
      trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
    },
    verified,
  };
}

type Coupon = { code: string; percent: number };

/**
 * A creator coupon still waiting on the hostel's first plan: the percent off
 * it carries, read straight off the referral row. `settleCouponPurchase`
 * claims the row once that plan is paid, so only the first invoice is cut.
 */
async function pendingCoupon(hostelId: Types.ObjectId): Promise<Coupon | null> {
  const row = await HostelReferralModel.findOne({
    kind: "PARTNER",
    purchasedAt: null,
    refereeDiscountPercent: { $gt: 0 },
    refereeHostelId: hostelId,
  })
    .select("code refereeDiscountPercent")
    .lean<{ code: string; refereeDiscountPercent: number } | null>();

  return row ? { code: row.code, percent: row.refereeDiscountPercent } : null;
}

/** An invoice's price with the coupon taken off, and the record of it. */
function withCoupon(listAmount: number, coupon: Coupon | null) {
  return coupon
    ? { amount: couponPrice(listAmount, coupon.percent), coupon: { ...coupon, listAmount } }
    : { amount: listAmount, coupon: null };
}

/** The end of the **paid** period running now; null on a trial, a lapsed plan or a lifetime one. */
export function paidUntil(subscription: SubscriptionRecord, now = new Date()) {
  const end = subscription.currentPeriodEnd ?? null;
  const trial = subscription.trialEndsAt?.getTime() === end?.getTime();

  return subscription.planId && end && end > now && !trial && !subscription.lifetimeSince ? end : null;
}

/**
 * What a plan bill charges: the plan's price (a coupon cuts only this) plus the
 * add-ons the hostel has switched on. The lifetime deal carries neither.
 */
export async function planBill(
  subscription: SubscriptionRecord,
  priced: { cycleMonths: number; cycleTotal: number; lifetime?: boolean; planId: string; planName: string },
  coupon: Coupon | null,
) {
  const price = withCoupon(priced.cycleTotal, priced.lifetime ? null : coupon);
  const now = new Date();
  const addons = priced.lifetime
    ? []
    : addonLines(await getSiteConfigSection("plans"), priced.planId, subscription.addons ?? [], {
        months: priced.cycleMonths,
        now,
        runningEnd: paidUntil(subscription, now),
      });

  return {
    addons,
    amount: price.amount + addonsTotal(addons),
    coupon: price.coupon,
    planName: nameWithAddons(priced.planName, addons),
  };
}

/**
 * The open invoice a plan bill has to settle with first. An add-on bill nobody
 * has paid on is withdrawn: its add-ons are still switched on, so they go on
 * the plan bill instead of leaving two open.
 */
async function openInvoiceForPlan(subscription: SubscriptionRecord, actorId: string | null) {
  const open = await findOpenInvoice(subscription._id);

  if (open?.kind !== "ADDON" || (await invoiceMonthsLocked(open))) return open;

  await voidInvoice(open, actorId);

  return null;
}

export async function voidInvoice(invoice: Pick<InvoiceRecord, "_id">, actorId: string | null) {
  return SubscriptionInvoiceModel.updateOne(
    { _id: invoice._id, status: "OPEN" },
    { $set: { status: "VOID", voidedAt: new Date(), voidedBy: actorId ? new Types.ObjectId(actorId) : null } },
  );
}

/**
 * An invoice that buys more time for a hostel already on the platform — the
 * "Get plan" checkout on the pricing page.
 *
 * Unlike `selectPlan` + `issueSubscriptionInvoice`, this works on an **active**
 * plan: the chosen plan and cycle are priced onto the invoice alone, and its
 * period starts where the running one ends, so paying it extends the plan
 * rather than restarting it. The subscription's own plan fields are only
 * changed when the invoice is paid in full (`applySettlement`), so an abandoned
 * checkout leaves the running plan exactly as it was.
 *
 * An invoice that is already outstanding is returned instead of raising a
 * second one: the hostel owes that first, and two open invoices would be two
 * answers to "what do I pay".
 */
export async function raiseRenewalInvoice(
  hostelId: string,
  input: {
    cycle: BillingCycle;
    /** The lifetime deal on `planId` instead of a cycle. */
    lifetime?: boolean;
    months?: number;
    planId: string;
  },
  /** Null when the renewal sweep raised it. */
  actorId: string | null,
  options: {
    /**
     * The price already agreed, instead of today's catalogue — the first bill
     * after the free months charges what the owner was quoted when they chose.
     */
    agreed?: Awaited<ReturnType<typeof pricePlan>>;
    deferDocument?: boolean;
    /** Due on this instant instead of the grace period from today. */
    dueAt?: Date;
    /** False when nothing was picked: an open invoice is returned as it stands. */
    reshape?: boolean;
  } = {},
) {
  await connectToDatabase();

  const subscription = await getOrCreateSubscription(hostelId);

  assertNotLifetime(subscription);

  const open =
    options.reshape === false
      ? await findOpenInvoice(subscription._id)
      : await openInvoiceForPlan(subscription, actorId);

  if (open) {
    /*
     * The self-serve checkout asking for the other kind — lifetime instead of
     * months, or back — on an invoice nothing has touched: reshaped in place,
     * so the owner is not stuck paying the one they opened first. Only there:
     * the renewal sweep must never turn somebody's lifetime invoice into months.
     */
    if (
      options.deferDocument &&
      options.reshape !== false &&
      open.kind !== "ADDON" &&
      Boolean(open.lifetime) !== Boolean(input.lifetime) &&
      !(await invoiceMonthsLocked(open))
    ) {
      const reshaped = input.lifetime
        ? await reshapeOpenInvoice(subscription, open, await priceLifetime(input.planId), actorId)
        : await reshapeOpenInvoice(
            subscription,
            open,
            await pricePlan(input.planId, input.cycle, input.months),
            actorId,
          );

      return { invoice: reshaped, reused: true };
    }

    return { invoice: await ensureInvoiceRaised(open, { required: false }), reused: true };
  }

  const hostel = await HostelModel.findById(subscription.hostelId)
    .select("name slug status verificationStatus kyc.status")
    .lean<{
      kyc?: { status?: string | null };
      name?: string;
      slug?: string;
      status?: string;
      verificationStatus?: string;
    } | null>();

  if (!hostel) {
    throw new SubscriptionError("Hostel not found.", "HOSTEL_NOT_FOUND", 404);
  }

  if (hostel.verificationStatus !== "VERIFIED") {
    throw new SubscriptionError(
      hostel.verificationStatus === "PENDING" || hostel.kyc?.status === "SUBMITTED"
        ? "This hostel is still being verified, so it cannot buy a plan yet. You will be emailed the moment it is."
        : NOT_VERIFIED_SEND_KYC,
      "NOT_VERIFIED",
      409,
    );
  }

  const lifetime = Boolean(input.lifetime) && !options.agreed;
  const priced = lifetime
    ? await priceLifetime(input.planId)
    : (options.agreed ?? (await pricePlan(input.planId, input.cycle, input.months)));

  await assertBranchesFit(subscription.hostelId, priced.planId);
  const operations = await getOperationsConfig();
  const issuedAt = new Date();
  const period = lifetime
    ? lifetimePeriod(issuedAt)
    : servicePeriod(priced.cycleMonths, subscription.currentPeriodEnd ?? null, issuedAt);
  const owner = await resolveBillingContact(subscription.hostelId);
  const invoiceNumber = await allocateNumber(subscription.hostelId, "SUBSCRIPTION_INVOICE");
  // The lifetime deal is always full price.
  const price = await planBill(
    subscription,
    { ...priced, lifetime },
    lifetime ? null : await pendingCoupon(subscription.hostelId),
  );

  const created = await SubscriptionInvoiceModel.create({
    addons: price.addons,
    agentId: subscription.agentId ?? null,
    amount: price.amount,
    billedTo: { email: owner.email, hostelName: hostel.name, name: owner.name },
    coupon: price.coupon,
    cycle: priced.cycle,
    cycleMonths: priced.cycleMonths,
    dueAt: options.dueAt ?? graceDeadline(issuedAt, operations.subscriptionDueGraceDays),
    hostelId: subscription.hostelId,
    invoiceNumber,
    issuedAt,
    lifetime,
    periodEnd: period.endsAt,
    periodStart: period.startsAt,
    planId: priced.planId,
    planName: price.planName,
    source: "PUBLIC",
    status: "OPEN",
    subscriptionId: subscription._id,
  });

  /*
   * The self-serve checkout holds the document back until Pay (which raises it
   * with `required: true`), so the owner can still change the months first —
   * Softmato has no void, and every change would otherwise leave an unpaid
   * document in their ledger.
   */
  const invoice = options.deferDocument
    ? (created.toObject() as InvoiceRecord)
    : await ensureInvoiceRaised(created.toObject() as InvoiceRecord, { required: false });

  // A running plan stays ACTIVE while its renewal is open: that is paying
  // early, not owing (see `plan-due-reminders.service.ts`).
  if (subscription.status !== "ACTIVE") {
    await HostelSubscriptionModel.updateOne(
      { _id: subscription._id },
      { $set: { status: "AWAITING_PAYMENT" } },
    );
  }

  await AuditLogModel.create({
    action: "SUBSCRIPTION_RENEWAL_INVOICE_ISSUED",
    actorId,
    actorType: actorId ? "USER" : "SYSTEM",
    entityId: invoice._id.toString(),
    entityType: "SubscriptionInvoice",
    hostelId: subscription.hostelId,
    metadata: {
      amount: price.amount,
      cycle: priced.cycle,
      invoiceNumber,
      lifetime,
      planId: priced.planId,
    },
  });

  return { invoice, reused: false };
}

/**
 * Re-prices an untouched open invoice into the shape the owner now asked for —
 * lifetime or a number of months — keeping its number, so Softmato (which has
 * no void) never sees a second document. Callers have checked it is unlocked.
 */
async function reshapeOpenInvoice(
  subscription: SubscriptionRecord,
  open: InvoiceRecord,
  priced: Awaited<ReturnType<typeof pricePlan>> & { lifetime?: boolean },
  actorId: string | null,
) {
  await assertBranchesFit(subscription.hostelId, priced.planId);

  const lifetime = Boolean(priced.lifetime);
  const from = open.issuedAt ?? new Date();
  const period = lifetime
    ? lifetimePeriod(from)
    : servicePeriod(priced.cycleMonths, subscription.currentPeriodEnd ?? null, from);
  const price = await planBill(
    subscription,
    { ...priced, lifetime },
    lifetime ? null : await pendingCoupon(subscription.hostelId),
  );

  await SubscriptionInvoiceModel.updateOne(
    { _id: open._id, status: "OPEN" },
    {
      $set: {
        addons: price.addons,
        amount: price.amount,
        coupon: price.coupon,
        cycle: priced.cycle,
        cycleMonths: priced.cycleMonths,
        lifetime,
        periodEnd: period.endsAt,
        periodStart: period.startsAt,
        planId: priced.planId,
        planName: price.planName,
      },
    },
  );

  await AuditLogModel.create({
    action: "SUBSCRIPTION_INVOICE_RESHAPED",
    actorId,
    actorType: actorId ? "USER" : "SYSTEM",
    entityId: String(open._id),
    entityType: "SubscriptionInvoice",
    hostelId: subscription.hostelId,
    metadata: {
      amount: price.amount,
      fromLifetime: Boolean(open.lifetime),
      fromPlanId: open.planId,
      lifetime,
      planId: priced.planId,
    },
  });

  return (await SubscriptionInvoiceModel.findById(open._id).lean<InvoiceRecord | null>()) ?? open;
}

/**
 * The id of the invoice a payment should go against.
 *
 * Raises the obvious error rather than returning null, because every caller is
 * about to take money and "there is nothing to pay" is a thing the payer needs
 * told, not a null to branch on.
 */
/**
 * Whether an open invoice may still be re-priced for a different number of
 * months: only while nothing can have been paid on it — still `OPEN`, not a
 * team registration's (the agent sold that one), no Softmato document yet
 * (Pay raises it), and no payment row of any kind against it.
 */
export async function invoiceMonthsLocked(invoice: {
  _id: Types.ObjectId;
  softmatoInvoiceId?: string | null;
  source?: string;
  status: string;
}) {
  /*
   * Locked once money is in or claimed. A Softmato document and abandoned
   * checkout attempts do not lock it: Pay then addresses the new amount through
   * a balance document (`checkoutDocumentFor`), which webhooks already match.
   */
  return (
    invoice.status !== "OPEN" ||
    invoice.source === "TEAM" ||
    Boolean(
      await SubscriptionPaymentModel.exists({
        invoiceId: invoice._id,
        $nor: [{ method: "SOFTMATO", status: { $in: ["PENDING", "FAILED"] } }],
      }),
    )
  );
}

/**
 * The plan a hostel is on once an invoice is paid: the higher of the two. A
 * higher plan takes over with the cycle bought; the same plan keeps the longer
 * cycle; a lower plan only adds its months to the plan in hand.
 */
export async function planAfterPayment(
  current: { cycleMonths?: number | null; planId?: string | null },
  invoice: { cycleMonths?: number | null; planId: string },
): Promise<"invoice" | "current"> {
  if (!current.planId) return "invoice";

  const catalog = await getSiteConfigSection("plans");
  const bought = planRank(catalog, invoice.planId);
  const held = planRank(catalog, current.planId);

  if (bought !== held) return bought > held ? "invoice" : "current";

  return (invoice.cycleMonths ?? 0) > (current.cycleMonths ?? 0) ? "invoice" : "current";
}

/** The self-serve checkout's month picker: re-prices the open invoice for `months` (1–12). */
export async function changeOpenInvoiceMonths(
  hostelId: string,
  months: number,
  actorId: string,
  /** Switch the plan too; settlement applies whatever plan the invoice carries. */
  planId?: string,
) {
  await connectToDatabase();

  const subscription = await getOrCreateSubscription(hostelId);

  assertNotLifetime(subscription);

  const open = await findOpenInvoice(subscription._id);

  if (!open) {
    throw new SubscriptionError("There is no open invoice to change.", "NO_OPEN_INVOICE", 409);
  }

  if (open.kind === "ADDON" || (await invoiceMonthsLocked(open))) {
    throw new SubscriptionError(
      "This invoice can no longer be changed. Pay it as it is.",
      "INVOICE_LOCKED",
      409,
    );
  }

  const priced = await pricePlan(planId ?? open.planId, cycleForMonths(months), months);

  await assertBranchesFit(subscription.hostelId, priced.planId);
  // From where the running plan ends, exactly as it was when the invoice was raised.
  const period = servicePeriod(
    priced.cycleMonths,
    subscription.currentPeriodEnd ?? null,
    open.issuedAt ?? new Date(),
  );
  const price = await planBill(subscription, priced, await pendingCoupon(subscription.hostelId));

  await SubscriptionInvoiceModel.updateOne(
    { _id: open._id, status: "OPEN" },
    {
      $set: {
        addons: price.addons,
        amount: price.amount,
        coupon: price.coupon,
        cycle: priced.cycle,
        cycleMonths: priced.cycleMonths,
        // Months chosen: whatever it was before, it is not the lifetime deal now.
        lifetime: false,
        periodEnd: period.endsAt,
        periodStart: period.startsAt,
        planId: priced.planId,
        planName: price.planName,
      },
    },
  );

  await AuditLogModel.create({
    action: "SUBSCRIPTION_INVOICE_MONTHS_CHANGED",
    actorId,
    entityId: String(open._id),
    entityType: "SubscriptionInvoice",
    hostelId: subscription.hostelId,
    metadata: { amount: price.amount, fromMonths: open.cycleMonths, fromPlanId: open.planId, months, planId: priced.planId },
  });

  return SubscriptionInvoiceModel.findById(open._id).lean<InvoiceRecord | null>();
}

export async function invoiceIdFor(hostelId: string) {
  await connectToDatabase();

  const subscription = await HostelSubscriptionModel.findOne({
    hostelId: await billingHostelId(hostelId),
  }).lean<SubscriptionRecord | null>();

  if (!subscription) {
    throw new SubscriptionError(
      "This hostel has no plan yet.",
      "NO_SUBSCRIPTION",
      404,
    );
  }

  const invoice = await findOpenInvoice(subscription._id);

  if (!invoice) {
    throw new SubscriptionError(
      "There is no outstanding invoice to pay.",
      "NO_OPEN_INVOICE",
      409,
    );
  }

  return invoice._id.toString();
}

/* ── Choosing a plan ───────────────────────────────────────────────────── */

/**
 * Records the owner's (or agent's) plan choice.
 *
 * Deliberately allowed while the hostel is still unverified. That is the whole
 * point of the state: the owner explores plans during the wait, picks one, and
 * the moment verification lands *Pay now* is already there rather than sending
 * them back to choose.
 *
 * Re-choosing is allowed right up until an invoice exists. Once one is raised,
 * changing plan would mean the document and the agreement disagree, so the
 * invoice has to be voided first — the guard says so rather than silently
 * repricing.
 */
export async function selectPlan(
  hostelId: string,
  input: {
    cycle: BillingCycle;
    /** The lifetime deal on `planId`: paid once, no free months. */
    lifetime?: boolean;
    planId: string;
  },
  actorId: string,
  /** `lifetimeGate: false` — the lifetime price is already paid; see `priceLifetime`. */
  options: { lifetimeGate?: boolean } = {},
) {
  await connectToDatabase();

  const subscription = await getOrCreateSubscription(hostelId);

  assertNotLifetime(subscription);

  if (subscription.status === "ACTIVE") {
    throw new SubscriptionError(
      "This hostel is already on an active plan.",
      "ALREADY_ACTIVE",
      409,
    );
  }

  const open = await findOpenInvoice(subscription._id);

  if (open) {
    throw new SubscriptionError(
      `Invoice ${open.invoiceNumber} is already outstanding for the ${open.planName}. Pay or cancel it before changing plan.`,
      "INVOICE_OUTSTANDING",
      409,
    );
  }

  const lifetime = Boolean(input.lifetime);
  const priced = lifetime
    ? await priceLifetime(input.planId, { gate: options.lifetimeGate ?? true })
    : await pricePlan(input.planId, input.cycle);

  await HostelSubscriptionModel.updateOne(
    { _id: subscription._id },
    {
      $set: {
        cycle: priced.cycle,
        cycleMonths: priced.cycleMonths,
        cycleTotal: priced.cycleTotal,
        // Zero on the lifetime deal: it starts the day it is paid.
        freeMonths: priced.freeMonths,
        lifetime,
        monthlyRate: priced.monthlyRate,
        planId: priced.planId,
        planName: priced.planName,
        selectedAt: new Date(),
        selectedBy: actorId,
        status: "SELECTED",
      },
    },
  );

  await AuditLogModel.create({
    action: "SUBSCRIPTION_PLAN_SELECTED",
    actorId,
    entityId: subscription._id.toString(),
    entityType: "HostelSubscription",
    hostelId: subscription.hostelId,
    metadata: { cycle: priced.cycle, lifetime, planId: priced.planId, total: priced.cycleTotal },
  });

  return getSubscriptionState(hostelId);
}

/* ── Raising the invoice ───────────────────────────────────────────────── */

/**
 * Raises the invoice for the chosen plan and returns it.
 *
 * On the public path this is *Pay now*, and the verification guard below is the
 * teeth behind the button being hidden — a client that posts anyway is refused
 * for the same reason, in the same words.
 *
 * Idempotent: an invoice already outstanding for this subscription is returned
 * rather than duplicated. A double-clicked button must not raise two demands
 * for the same money.
 */
export async function issueSubscriptionInvoice(
  hostelId: string,
  actorId: string,
  options: {
    agentId?: string | null;
    /**
     * A document the owner already paid before this invoice existed — a team
     * agent's pre-publish collection (`team-prepayment.service.ts`). Its number
     * came from this hostel's own sequence and its amount is what was paid, so
     * the invoice is written onto it rather than raising a second one.
     */
    prepaid?: {
      amount: number;
      invoiceNumber: string;
      softmatoInvoiceId: string;
      softmatoInvoiceNo: string;
    };
    requireVerified?: boolean;
    source?: "PUBLIC" | "TEAM";
  } = {},
) {
  await connectToDatabase();

  const requireVerified = options.requireVerified ?? true;
  const subscription = await getOrCreateSubscription(hostelId, {
    agentId: options.agentId,
    source: options.source,
  });

  if (!subscription.planId || !subscription.cycle) {
    throw new SubscriptionError(
      "Choose a plan before asking for an invoice.",
      "NO_PLAN_SELECTED",
      409,
    );
  }

  const existing = await openInvoiceForPlan(subscription, actorId);

  /*
   * An invoice already outstanding is returned rather than duplicated — a
   * double-tapped button must not raise two demands for one payment. It is put
   * back through `ensureInvoiceRaised` on the way out because the local row and
   * the Softmato document are two writes, and the first can outlive a failure
   * of the second. Resuming here is what turns that into a delay rather than an
   * invoice nobody can pay.
   */
  if (existing?.kind === "ADDON") {
    throw new SubscriptionError(
      `A payment for invoice ${existing.invoiceNumber} is being checked. Finish it before billing the plan.`,
      "INVOICE_LOCKED",
      409,
    );
  }

  if (existing) {
    return ensureInvoiceRaised(existing, { required: false });
  }

  const hostel = await HostelModel.findById(subscription.hostelId)
    .select("name contact slug status verificationStatus")
    .lean<{
      contact?: { email?: string; phone?: string };
      name?: string;
      slug?: string;
      status?: string;
      verificationStatus?: string;
    } | null>();

  if (!hostel) {
    throw new SubscriptionError("Hostel not found.", "HOSTEL_NOT_FOUND", 404);
  }

  if (requireVerified && hostel.verificationStatus !== "VERIFIED") {
    throw new SubscriptionError(
      "This hostel has not been verified yet, so it cannot be invoiced. You will be emailed the moment it is.",
      "NOT_VERIFIED",
      409,
    );
  }

  /*
   * One instant for both, so the deadline is counted from the day the invoice
   * says it was issued rather than from a clock read a few statements apart.
   */
  const operations = await getOperationsConfig();
  const issuedAt = new Date();
  const dueAt = graceDeadline(issuedAt, operations.subscriptionDueGraceDays);
  /*
   * The period, fixed here and printed as the document's service dates. A team
   * registration starts it the moment the hostel is filed (`startPlanPeriod`),
   * and a later settlement reads it back to know that has already happened.
   */
  const lifetime = Boolean(subscription.lifetime);

  /*
   * A lifetime choice made days ago (public flow: chosen before verification)
   * is checked again before it is billed — the window may have closed or the
   * last seat gone meanwhile. Money already taken (`prepaid`) is not refused.
   */
  if (lifetime && !options.prepaid) {
    await priceLifetime(subscription.planId);
  }

  const period = lifetime
    ? lifetimePeriod(issuedAt)
    : servicePeriod(subscription.cycleMonths || 1, subscription.currentPeriodEnd ?? null, issuedAt);

  const source = options.source ?? subscription.source ?? "PUBLIC";
  const owner = await resolveBillingContact(subscription.hostelId);
  const { prepaid } = options;
  const invoiceNumber =
    prepaid?.invoiceNumber ?? (await allocateNumber(subscription.hostelId, "SUBSCRIPTION_INVOICE"));
  // Add-ons switched on during the trial join this bill too. Never one already paid.
  const bill =
    prepaid || lifetime || !subscription.cycleTotal
      ? null
      : await planBill(
          subscription,
          {
            cycleMonths: subscription.cycleMonths || 1,
            cycleTotal: subscription.cycleTotal,
            planId: subscription.planId,
            planName: subscription.planName ?? "",
          },
          null,
        );
  const amount = prepaid?.amount ?? bill?.amount ?? subscription.cycleTotal;
  const planName = bill?.planName ?? subscription.planName;

  /*
   * **Our row first, their document second**, and the order is the whole
   * design.
   *
   * These are two writes to two systems and there is no transaction across
   * them. Whichever goes first, a crash between them leaves one side ahead —
   * so the question is which orphan is survivable.
   *
   * Ours first leaves an obligation recorded with no paper yet: the owner sees
   * what they owe, the next attempt to pay raises the document, and
   * `external_ref` is derived from a number that already exists so the retry
   * lands on the same invoice rather than a second one.
   *
   * Theirs first would leave the opposite — an invoice raised under the parent
   * company's name, in their ledger, that nothing here points at. Nobody would
   * ever pay it and nobody would know to void it.
   */
  const created = await SubscriptionInvoiceModel.create({
    addons: bill?.addons ?? [],
    agentId: options.agentId ?? subscription.agentId ?? null,
    amount,
    billedTo: { email: owner.email, hostelName: hostel.name, name: owner.name },
    cycle: subscription.cycle,
    cycleMonths: subscription.cycleMonths,
    dueAt,
    hostelId: subscription.hostelId,
    invoiceNumber,
    issuedAt,
    lifetime,
    periodEnd: period.endsAt,
    periodStart: period.startsAt,
    planId: subscription.planId,
    planName,
    source,
    status: "OPEN",
    subscriptionId: subscription._id,
    // With both handles set, `ensureInvoiceRaised` below keeps the paid document.
    ...(prepaid
      ? {
          documentUrl: documentDownloadUrl("invoice", invoiceNumber),
          softmatoInvoiceId: prepaid.softmatoInvoiceId,
          softmatoInvoiceNo: prepaid.softmatoInvoiceNo,
        }
      : {}),
  });

  const invoice = await ensureInvoiceRaised(
    created.toObject() as InvoiceRecord,
    { required: false },
  );

  await HostelSubscriptionModel.updateOne(
    { _id: subscription._id },
    { $set: { status: "AWAITING_PAYMENT" } },
  );

  await AuditLogModel.create({
    action: "SUBSCRIPTION_INVOICE_ISSUED",
    actorId,
    entityId: invoice._id.toString(),
    entityType: "SubscriptionInvoice",
    hostelId: subscription.hostelId,
    metadata: {
      amount,
      invoiceNumber,
      lifetime,
      planId: subscription.planId,
      prepaid: Boolean(prepaid),
    },
  });

  // Already paid: the settlement that follows sends the one email that is true.
  if (prepaid) {
    return invoice;
  }

  const catalog = await getSiteConfigSection("plans");

  await onInvoiceIssued({
    hostelId: subscription.hostelId,
    amount: amount ?? 0,
    cycleLabel: lifetime
      ? "Lifetime"
      : (catalog.cycleLabels[subscription.cycle] ?? subscription.cycle),
    documentUrl: invoice.documentUrl ?? null,
    dueAt,
    hostelLive: hostel.status === "PUBLISHED",
    hostelName: hostel.name ?? "",
    hostelSlug: hostel.slug ?? null,
    invoiceNumber,
    ownerEmail: owner.email,
    ownerName: owner.name,
    planName: planName ?? "",
    source: source === "TEAM" ? "TEAM" : "PUBLIC",
  });

  return invoice;
}

/**
 * The setup fee a field agent collects at registration, as its own invoice.
 *
 * Not a plan invoice: no period, no due date, and nothing about the plan moves
 * when it is paid (`applySettlement` returns early on it). It goes through the
 * same numbering, Softmato document, cash filing and receipt as any payment to
 * us, and settling it in full is what earns the agent their commission.
 *
 * Sends no email of its own: the owner hears about it in the registration
 * email, which states the amount the agent reported.
 */
export async function issueSetupFeeInvoice(
  hostelId: string,
  amount: number,
  agentId: string,
  options: {
    /** The online payment taken before publish, whose document this invoice adopts. */
    prepaid?: { invoiceNumber: string; softmatoInvoiceId: string; softmatoInvoiceNo: string };
  } = {},
) {
  await connectToDatabase();

  const subscription = await getOrCreateSubscription(hostelId, { agentId, source: "TEAM" });
  const hostel = await HostelModel.findById(subscription.hostelId)
    .select("name")
    .lean<{ name?: string } | null>();
  const owner = await resolveBillingContact(subscription.hostelId);
  const { prepaid } = options;
  const invoiceNumber =
    prepaid?.invoiceNumber ?? (await allocateNumber(subscription.hostelId, "SUBSCRIPTION_INVOICE"));

  const created = await SubscriptionInvoiceModel.create({
    agentId,
    amount,
    billedTo: { email: owner.email, hostelName: hostel?.name, name: owner.name },
    // The plan chosen that day, for the record — required by the schema, read by nothing.
    cycle: subscription.cycle ?? "monthly",
    cycleMonths: 1,
    dueAt: null,
    hostelId: subscription.hostelId,
    invoiceNumber,
    issuedAt: new Date(),
    kind: "SETUP_FEE",
    planId: subscription.planId ?? "setup-fee",
    planName: "Setup fee",
    source: "TEAM",
    status: "OPEN",
    subscriptionId: subscription._id,
    ...(prepaid
      ? {
          documentUrl: documentDownloadUrl("invoice", invoiceNumber),
          softmatoInvoiceId: prepaid.softmatoInvoiceId,
          softmatoInvoiceNo: prepaid.softmatoInvoiceNo,
        }
      : {}),
  });

  const invoice = await ensureInvoiceRaised(created.toObject() as InvoiceRecord, {
    required: false,
  });

  await AuditLogModel.create({
    action: "SETUP_FEE_INVOICE_ISSUED",
    actorId: agentId,
    entityId: invoice._id.toString(),
    entityType: "SubscriptionInvoice",
    hostelId: subscription.hostelId,
    metadata: { amount, invoiceNumber, prepaid: Boolean(prepaid) },
  });

  return invoice;
}

/* ── Raising the document on Softmato ───────────────────────────── */

/**
 * What the Softmato document for this invoice says: who is billed, the line,
 * the plan block and the service period. Shared by the invoice itself and by
 * a balance document (`balance-document.ts`), which differs only in amount and
 * number.
 */
export async function invoiceDocumentInput(invoice: InvoiceRecord): Promise<EnsureInvoiceInput> {
  // A setup fee is one line and buys no period, so it prints no service dates
  // and none of the plan's features.
  if (invoice.kind === "SETUP_FEE") {
    return {
      amount: invoice.amount,
      customer: {
        hostelId: invoice.hostelId.toString(),
        name: invoice.billedTo?.hostelName || invoice.billedTo?.name || "Hostel",
        ...(invoice.billedTo?.email ? { email: invoice.billedTo.email } : {}),
      },
      description: `Setup fee — ${invoice.billedTo?.hostelName || "hostel registration"}`,
      dueAt: null,
      invoiceNumber: invoice.invoiceNumber,
    };
  }

  // Services for the period already running: its days, and no plan block.
  if (invoice.kind === "ADDON") {
    return {
      amount: invoice.amount,
      customer: {
        hostelId: invoice.hostelId.toString(),
        name: invoice.billedTo?.hostelName || invoice.billedTo?.name || "Hostel",
        ...(invoice.billedTo?.email ? { email: invoice.billedTo.email } : {}),
      },
      description: `${invoice.planName} — plan add-on`,
      dueAt: null,
      invoiceNumber: invoice.invoiceNumber,
      lines: invoiceLines(invoice, ""),
      serviceEndsAt: invoice.periodEnd ?? null,
      serviceStartsAt: invoice.periodStart ?? null,
    };
  }

  const catalog = await getSiteConfigSection("plans");

  // Native Branding: its own line and its own days, and no plan block.
  if (invoice.kind === "NATIVE_SETUP" || invoice.kind === "NATIVE") {
    const name = invoice.billedTo?.hostelName || invoice.billedTo?.name || "Hostel";

    return {
      amount: invoice.amount,
      customer: {
        hostelId: invoice.hostelId.toString(),
        name,
        ...(invoice.billedTo?.email ? { email: invoice.billedTo.email } : {}),
      },
      description: `${invoice.planName} — ${invoice.kind === "NATIVE" ? monthsLabel(catalog, invoice.cycleMonths || 1) : name}`,
      dueAt: invoice.dueAt ?? null,
      invoiceNumber: invoice.invoiceNumber,
      ...(invoice.kind === "NATIVE" && invoice.periodStart && invoice.periodEnd
        ? { serviceEndsAt: invoice.periodEnd, serviceStartsAt: invoice.periodStart }
        : {}),
    };
  }

  const subscription = await HostelSubscriptionModel.findById(
    invoice.subscriptionId,
  ).lean<SubscriptionRecord | null>();

  /*
   * The lifetime deal prints as what it is: one line, "Go — Lifetime", from
   * the day it was raised and with no end date — the far-future sentinel is a
   * database convenience, not something to put on a statutory document.
   */
  if (invoice.lifetime) {
    return {
      amount: invoice.amount,
      customer: {
        hostelId: invoice.hostelId.toString(),
        name: invoice.billedTo?.hostelName || invoice.billedTo?.name || "Hostel",
        ...(invoice.billedTo?.email ? { email: invoice.billedTo.email } : {}),
      },
      description: `${invoice.planName} — Lifetime`,
      dueAt: invoice.dueAt ?? null,
      invoiceNumber: invoice.invoiceNumber,
      presentation: buildPresentation({
        billingPeriod: "Lifetime",
        cycleLabel: "Lifetime",
        cycleMonths: invoice.cycleMonths,
        plan: catalog.plans.find((tier) => tier.id === invoice.planId) ?? null,
        planName: invoice.planName,
      }),
      // No service period. A lifetime sale has a start and no end, and a
      // half-open period is not one Softmato can defer revenue over — the
      // invoice was refused and the checkout died at "Reading your invoice".
      // Like the setup fee, it is earned when it is paid.
    };
  }

  // The stored pair when the invoice has one, so a retry prints the dates the
  // hostel was already given rather than recomputing them from a later day.
  const period =
    invoice.periodStart && invoice.periodEnd
      ? { endsAt: invoice.periodEnd, startsAt: invoice.periodStart }
      : servicePeriod(
          invoice.cycleMonths,
          subscription?.currentPeriodEnd ?? null,
          invoice.issuedAt ?? new Date(),
        );

  return {
    amount: invoice.amount,
    customer: {
      hostelId: invoice.hostelId.toString(),
      name: invoice.billedTo?.hostelName || invoice.billedTo?.name || "Hostel",
      ...(invoice.billedTo?.email ? { email: invoice.billedTo.email } : {}),
    },
    /*
     * The line as it prints on the document. The cycle label comes from the
     * catalogue rather than the enum so the invoice reads the way the pricing
     * page reads — "6 months", not "halfYearly".
     */
    description: `${invoice.planName} — ${monthsLabel(catalog, invoice.cycleMonths || cycleMonths(invoice.cycle))}`,
    dueAt: invoice.dueAt ?? null,
    invoiceNumber: invoice.invoiceNumber,
    lines: invoiceLines(
      invoice,
      monthsLabel(catalog, invoice.cycleMonths || cycleMonths(invoice.cycle)),
    ),
    /*
     * The plan in our own words, rendered beside the amount on the checkout
     * page and under the line items on the invoice. Built defensively: every
     * string in it comes from a catalogue a platform owner edits in a form,
     * and Softmato refuses a block that quotes a price. See
     * `softmato/presentation.ts` for why a dropped bullet beats a `422`.
     */
    presentation: buildPresentation({
      cycleLabel: monthsLabel(catalog, invoice.cycleMonths || cycleMonths(invoice.cycle)),
      cycleMonths: invoice.cycleMonths,
      plan: catalog.plans.find((tier) => tier.id === invoice.planId) ?? null,
      planName: invoice.planName,
    }),
    serviceEndsAt: period.endsAt,
    serviceStartsAt: period.startsAt,
  };
}

/**
 * Makes sure this invoice has a statutory document behind it, and returns it.
 *
 * Idempotent twice over. It returns early when the handles are already stored,
 * and even if it did not, `external_ref` is derived from `invoiceNumber` — a
 * repeat returns the invoice Softmato already has rather than raising a second
 * one. That is what makes it safe to call from anywhere that needs the document
 * to exist: at issue, at checkout, from a retry.
 *
 * ## `required` decides what a failure means
 *
 * At issue time it is `false`. The obligation is real whether or not the API
 * answered, the owner should still be told what they owe, and the next attempt
 * to pay will raise the paper. Failing the whole Pay-now because a document
 * service was briefly unreachable would turn a delay into a dead end.
 *
 * At checkout time it is `true`, because there is nothing to check out
 * against: `POST /v1/checkout` is addressed by their invoice id and reads the
 * amount from it. A checkout with no invoice is not a degraded payment, it is
 * no payment.
 */
export async function ensureInvoiceRaised(
  invoice: InvoiceRecord,
  options: { required?: boolean } = {},
): Promise<InvoiceRecord> {
  if (invoice.softmatoInvoiceId && invoice.softmatoInvoiceNo) return invoice;

  const input = await invoiceDocumentInput(invoice);

  try {
    const raised = await issueInvoiceDocument(input);

    await SubscriptionInvoiceModel.updateOne(
      { _id: invoice._id },
      {
        $set: {
          documentUrl: raised.documentUrl,
          softmatoInvoiceId: raised.softmatoInvoiceId,
          softmatoInvoiceNo: raised.softmatoInvoiceNo,
        },
      },
    );

    return {
      ...invoice,
      documentUrl: raised.documentUrl,
      softmatoInvoiceId: raised.softmatoInvoiceId,
      softmatoInvoiceNo: raised.softmatoInvoiceNo,
    };
  } catch (error) {
    if (options.required !== false) throw error;

    console.error(
      JSON.stringify({
        action: "subscription_invoice_document_deferred",
        invoiceNumber: invoice.invoiceNumber,
        level: "error",
        message: error instanceof Error ? error.message : String(error),
      }),
    );

    /*
     * **No stand-in.** Softmato issues every invoice; a number of our own here
     * would be a second invoice for the same money. The invoice waits, and when
     * Softmato was simply unreachable the owner is emailed the moment it is
     * raised (`softmato/retry.ts`).
     */
    if (isSoftmatoDown(error)) {
      const contact = await resolveBillingContact(invoice.hostelId);

      await rememberTask({
        email: contact.email || null,
        kind: "PLAN_PAYMENT",
        link: `${siteUrl()}/hostel-admin/billing`,
        name: contact.name || null,
        ref: String(invoice._id),
      });
    }

    return invoice;
  }
}

/** The address a plan document is sent to: the hostel's owner. */
export async function resolveBillingContact(hostelId: Types.ObjectId) {
  const { UserModel } = await import("@hostel/db/models/User");
  const hostel = await HostelModel.findById(hostelId)
    .select("ownerId contact")
    .lean<{
      contact?: { email?: string };
      ownerId?: Types.ObjectId;
    } | null>();

  const owner = hostel?.ownerId
    ? await UserModel.findById(hostel.ownerId)
        .select("name email")
        .lean<{ email?: string; name?: string } | null>()
    : null;

  return {
    email: owner?.email ?? hostel?.contact?.email ?? "",
    name: owner?.name ?? "",
  };
}

/**
 * Superadmin recharge: puts a hostel on `planId` for `months` more, at once,
 * with no invoice and no payment.
 *
 * Additive — the months land on top of whatever is still running, never
 * replacing it — and the plan becomes the recharged one from now. Any open
 * invoice is left alone.
 */
// ponytail: no payment recorded; add an invoice + PAID payment when recharges must be verified.
export async function rechargeSubscription(
  hostelId: string,
  input: { months: number; planId: string },
  actorId: string,
) {
  await connectToDatabase();

  const subscription = await getOrCreateSubscription(hostelId);
  assertNotLifetime(subscription);

  const priced = await pricePlan(input.planId, "monthly", input.months);
  const now = new Date();
  const runningEnd = subscription.currentPeriodEnd ?? null;
  const period = servicePeriod(priced.cycleMonths, runningEnd, now);
  const extending = Boolean(runningEnd && runningEnd.getTime() > now.getTime());
  const activatedAt =
    extending && subscription.activatedAt ? subscription.activatedAt : period.startsAt;

  await HostelSubscriptionModel.updateOne(
    { _id: subscription._id },
    {
      $set: {
        activatedAt,
        currentPeriodEnd: period.endsAt,
        cycle: priced.cycle,
        cycleMonths: priced.cycleMonths,
        cycleTotal: priced.cycleTotal,
        dueBy: null,
        monthlyRate: priced.monthlyRate,
        planId: priced.planId,
        planName: priced.planName,
        selectedAt: subscription.selectedAt ?? now,
        status: "ACTIVE",
      },
    },
  );

  await AuditLogModel.create({
    action: "SUBSCRIPTION_RECHARGED",
    actorId,
    actorType: "USER",
    entityId: subscription._id.toString(),
    entityType: "HostelSubscription",
    hostelId: subscription.hostelId,
    metadata: {
      from: runningEnd,
      months: priced.cycleMonths,
      planId: priced.planId,
      to: period.endsAt,
    },
  });

  return { currentPeriodEnd: period.endsAt, planName: priced.planName };
}
