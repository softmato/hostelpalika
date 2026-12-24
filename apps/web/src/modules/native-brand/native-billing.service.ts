import "server-only";

import type { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { billingHostelId } from "@/modules/billing/billing-hostel";
import { voidUnpaidInvoice } from "@/modules/billing/cancel-invoice.service";
import { receiptFilter } from "@/modules/billing/documents/deliver";
import {
  allocateNumber,
  ensureInvoiceRaised,
  getOrCreateSubscription,
  outstandingFor,
  resolveBillingContact,
  SubscriptionError,
  type InvoiceRecord,
} from "@/modules/billing/subscription.service";
import { attach, formatEmailDate, hostelBillingUrl } from "@/modules/hostels/hostel-registration.events";
import { forgetNativeBrands, nativeBrands, type NativeBrandRow } from "@/modules/native-brand/native-brand.service";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { PLAN_DUE_NOTIFICATION_TYPE } from "@/modules/notifications/push-routing";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { HostelModel } from "@hostel/db/models/Hostel";
import { NativeBrandModel } from "@hostel/db/models/NativeBrand";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { SubscriptionPaymentModel } from "@hostel/db/models/SubscriptionPayment";
import { formatBsDate, hostelDayEnd, hostelDaysBetween } from "@hostel/shared/calendar/bs";
import { sendEmail } from "@hostel/shared/email/sender";
import { nativeBrandingDueEmail } from "@hostel/shared/email/templates/billing/plan-due";
import { formatRupees } from "@hostel/shared/email/templates/billing/subscription-invoice";
import { cycleMonths, type BillingCycle } from "@hostel/shared/plans/catalog";
import {
  NATIVE_BILL_KINDS,
  NATIVE_GRACE_DAYS,
  NATIVE_PLAN_ID,
  nativeNextPeriod,
  nativeNotice,
  nativeStatus,
} from "@hostel/shared/plans/native-brand";

/**
 * Native Branding's money on the backup site (docs/NATIVE_BRANDING.md §4). Go:
 * `billing/native.go`, which also raises the setup bills and presses Go live; those are
 * superadmin's, and superadmin works on the main server only.
 *
 * Its bills sit on the main hostel's account beside the plan's and never move the plan.
 */

const OPEN = { $in: ["OPEN", "PARTIAL"] };

const switchedOff = () =>
  new SubscriptionError("Native Branding is switched off by our team. Contact us before paying.", "NATIVE_BRANDING_OFF", 409);

/** The brand itself, not what is remembered: money is decided on it. */
async function brandOf(main: Types.ObjectId) {
  const brand = await NativeBrandModel.findOne({ hostelId: main }).lean<NativeBrandRow | null>();

  if (!brand) throw new SubscriptionError("This hostel does not have Native Branding.", "NATIVE_BRAND_NOT_FOUND", 404);

  return brand;
}

function openPeriodBill(main: Types.ObjectId) {
  return SubscriptionInvoiceModel.findOne({ hostelId: main, kind: "NATIVE", status: OPEN })
    .sort({ createdAt: -1 })
    .lean<InvoiceRecord | null>();
}

/** Native Branding is the owner's business: nobody else may see it or pay it. */
export async function isNativeOwner(hostelId: string, userId: string) {
  return Boolean(await HostelModel.exists({ _id: await billingHostelId(hostelId), ownerId: userId }));
}

export async function assertNativeOwner(hostelId: string, userId: string) {
  if (!(await isNativeOwner(hostelId, userId))) throw new SubscriptionError("Only the hostel's owner can open Native Branding.", "OWNER_ONLY", 403);
}

/** A bill or receipt of Native Branding, asked for by staff who are not the owner. */
export async function isNotTheirs(kind: "invoice" | "receipt", number: string, hostelIds: string[], userId: string) {
  await connectToDatabase();
  const paid = kind === "receipt" ? await SubscriptionPaymentModel.findOne(receiptFilter(number, hostelIds)).select("invoiceId").lean<{ invoiceId: Types.ObjectId } | null>() : null;
  if (kind === "receipt" && !paid) return false;
  const bill = await SubscriptionInvoiceModel.findOne({
    ...(paid ? { _id: paid.invoiceId } : { invoiceNumber: number }),
    hostelId: { $in: hostelIds },
    kind: { $in: NATIVE_BILL_KINDS },
  }).select("hostelId").lean<{ hostelId: Types.ObjectId } | null>();

  return bill !== null && !(await isNativeOwner(String(bill.hostelId), userId));
}

/**
 * The bill for one more period, at the price this client agreed. One is open at a time:
 * asking again answers with it. Another length, or a price that has changed since, replaces
 * it while nothing has been paid on it. Before the go-live day, a first period that costs more
 * than what was paid for it is billed for the rest.
 */
export async function raiseNativeBill(hostelId: string | Types.ObjectId, cycle: BillingCycle, actorId: string | null, now = new Date()) {
  await connectToDatabase();

  const main = await billingHostelId(hostelId);
  const brand = await brandOf(main);
  const open = await openPeriodBill(main);
  const end = brand.period?.end ?? null;
  // Paid and waiting for the go-live day: all of one length. Go: `firstNativePaid`.
  const first = end
    ? []
    : await SubscriptionInvoiceModel.find({ hostelId: main, kind: "NATIVE", periodStart: null, status: "PAID" }).lean<InvoiceRecord[]>();
  const price = brand.price?.[cycle] ?? 0;
  const amount = price - first.reduce((sum, bill) => sum + bill.amount, 0);

  if (open?.cycle === cycle && open.amount === amount) return open;
  if (brand.offAt) throw switchedOff();
  if (price <= 0) throw new SubscriptionError("Choose monthly, half-yearly or yearly.", "NATIVE_PRICE_MISSING", 422);
  if (first[0] && first[0].cycle !== cycle) {
    throw new SubscriptionError("The first period is already paid, for another length.", "NATIVE_FIRST_PERIOD_PAID", 409);
  }

  const period = end && nativeNextPeriod(end, now, cycleMonths(cycle));

  if (open) await voidUnpaidInvoice(open, actorId, now);
  if (amount <= 0) {
    throw new SubscriptionError("The first period is already paid. It starts on the go-live day.", "NATIVE_FIRST_PERIOD_PAID", 409);
  }

  const subscription = await getOrCreateSubscription(main);
  const hostel = await HostelModel.findById(main).select("name").lean<{ name?: string } | null>();
  const owner = await resolveBillingContact(main);
  const invoiceNumber = await allocateNumber(main, "SUBSCRIPTION_INVOICE");

  let created: InvoiceRecord;

  try {
    created = (
      await SubscriptionInvoiceModel.create({
        amount,
        billedTo: { email: owner.email, hostelName: hostel?.name, name: owner.name },
        cycle,
        cycleMonths: cycleMonths(cycle),
        dueAt: end && end > now ? end : null,
        hostelId: main,
        invoiceNumber,
        issuedAt: now,
        kind: "NATIVE",
        periodEnd: period?.end ?? null,
        periodStart: period?.start ?? null,
        planId: NATIVE_PLAN_ID,
        planName: "Native Branding",
        source: "PUBLIC",
        status: "OPEN",
        subscriptionId: subscription._id,
      })
    ).toObject() as InvoiceRecord;
  } catch (error) {
    // Two presses at once: the index keeps one open bill, and both get it.
    const won = (error as { code?: number })?.code === 11000 ? await openPeriodBill(main) : null;

    if (won) return won;
    throw error;
  }

  const invoice = await ensureInvoiceRaised(created, { required: false });

  await AuditLogModel.create({
    action: "NATIVE_BILL_ISSUED",
    actorId,
    actorType: actorId ? "USER" : "SYSTEM",
    entityId: invoice._id.toString(),
    entityType: "SubscriptionInvoice",
    hostelId: main,
    metadata: { amount, cycle, invoiceNumber, kind: "NATIVE" },
  });

  return invoice;
}

/**
 * Makes an open period's bill again at the price agreed now. One that needs no change, or that
 * money is on its way for, stays, so it is asked again each morning. Go: `RepriceNative`, which
 * does the setup bill too.
 */
export async function repriceNativeBill(main: Types.ObjectId, actorId: string | null, now = new Date()) {
  const open = await openPeriodBill(main);

  try {
    return open && (await raiseNativeBill(main, open.cycle, actorId, now));
  } catch (error) {
    if (!(error instanceof SubscriptionError && error.status === 409)) throw error;

    return open;
  }
}

/** An open Native Branding bill of this hostel, by its number. */
export async function payableNativeInvoice(hostelId: string, invoiceNumber: string) {
  await connectToDatabase();

  const main = await billingHostelId(hostelId);
  const invoice = await SubscriptionInvoiceModel.findOne({
    hostelId: main,
    invoiceNumber,
    kind: { $in: NATIVE_BILL_KINDS },
    status: OPEN,
  }).lean<InvoiceRecord | null>();

  if (!invoice) throw new SubscriptionError("There is no outstanding invoice to pay.", "NO_OPEN_INVOICE", 409);
  if (invoice.kind === "NATIVE" && (await brandOf(main)).offAt) throw switchedOff();

  return invoice;
}

/**
 * Gives a brand the period this bill paid for. Proof sent in grace counts from the day it
 * was sent, not the day we checked it. Before go-live the paid period waits for that day.
 */
export async function startNativePeriod(
  invoice: Pick<InvoiceRecord, "_id" | "cycle" | "cycleMonths" | "hostelId" | "kind">,
  claimedAt: Date | null,
  now = new Date(),
) {
  if (invoice.kind !== "NATIVE") return;

  const brand = await NativeBrandModel.findOne({ hostelId: invoice.hostelId }).lean<NativeBrandRow | null>();
  const old = brand?.period?.end;

  if (!brand || brand.stage !== "LIVE" || !old) return;

  const paidAt = claimedAt && claimedAt <= hostelDayEnd(old, NATIVE_GRACE_DAYS) ? claimedAt : now;
  const { end, start } = nativeNextPeriod(old, paidAt, invoice.cycleMonths || 1);

  await NativeBrandModel.updateOne({ hostelId: invoice.hostelId }, { $set: { period: { cycle: invoice.cycle, end, start } } });
  // The bill says the days it really bought: paid after Off, they moved.
  await SubscriptionInvoiceModel.updateOne({ _id: invoice._id }, { $set: { periodEnd: end, periodStart: start } });
  forgetNativeBrands();
}

/** Written down before it is sent, so a repeated run sends nothing twice. */
async function claimNotice(invoiceId: Types.ObjectId, channel: "bell" | "email", offset: number, now: Date) {
  const claimed = await SubscriptionInvoiceModel.updateOne(
    { _id: invoiceId, "reminders.sent": { $not: { $elemMatch: { channel, offset } } } },
    { $push: { "reminders.sent": { at: now, channel, offset } } },
  );

  return claimed.modifiedCount === 1;
}

/**
 * The bell and the push. It states facts and never says where to pay: Google Play bars
 * that inside an app that sells business software.
 */
export function composeNativeDue(hostel: string, amount: number, invoiceNumber: string, end: Date, now: Date) {
  const days = hostelDaysBetween(now, end);
  const body = `${hostel} · ${formatRupees(amount)} due`;

  if (days < 0) {
    return {
      body: `${body}. Your own name shows until ${formatBsDate(hostelDayEnd(end, NATIVE_GRACE_DAYS))}. Invoice ${invoiceNumber}.`,
      title: "Native Branding has ended",
    };
  }

  return {
    body: `${body} ${formatBsDate(end)}. Invoice ${invoiceNumber}.`,
    title: `Native Branding ends ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}`,
  };
}

/**
 * Raises the bill of every brand whose period ends within a week and tells its owner, and
 * nobody else, on §4's days. It runs with the plan renewals each morning, and first gives
 * every brand's open bill the price agreed now.
 */
export async function runNativeRenewals(now = new Date()) {
  const totals = { failed: 0, raised: 0, told: 0 };

  for (const brand of await nativeBrands()) {
    try {
      const done = await renew(brand, now);

      totals.raised += Number(done.raised);
      totals.told += Number(done.told);
    } catch (error) {
      totals.failed += 1;
      console.error(
        JSON.stringify({
          action: "native_renewal_failed",
          hostelId: String(brand.hostelId),
          level: "error",
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  return totals;
}

async function renew(brand: NativeBrandRow, now: Date) {
  const done = { raised: false, told: false };
  const main = brand.hostelId;

  await repriceNativeBill(main, null, now);

  const end = brand.period?.end;
  const cycle = brand.period?.cycle;
  const { state } = nativeStatus({ end: end ?? null, offAt: brand.offAt ?? null, stage: brand.stage }, now);

  if (!end || !cycle || brand.offAt || (state !== "LIVE" && state !== "GRACE")) return done;

  const offset = nativeNotice(hostelDaysBetween(now, end));

  if (offset === null) return done;

  const hostel = await HostelModel.findById(main)
    .select("isDeleted name ownerId slug")
    .lean<{ isDeleted?: boolean; name?: string; ownerId?: Types.ObjectId | null; slug?: string } | null>();

  if (!hostel || hostel.isDeleted) return done;

  let invoice = await openPeriodBill(main);

  if (!invoice) {
    invoice = await raiseNativeBill(main, cycle, null, now);
    done.raised = true;
  }

  // Proof we are still checking: the owner has done their part.
  if (await SubscriptionPaymentModel.exists({ invoiceId: invoice._id, status: "IN_REVIEW" })) return done;

  const { outstanding } = await outstandingFor(invoice);
  const slug = hostel.slug ?? "";

  if (hostel.ownerId && (await claimNotice(invoice._id, "bell", offset, now))) {
    await createInAppNotification({
      ...composeNativeDue(hostel.name ?? "", outstanding, invoice.invoiceNumber, end, now),
      actionUrl: `/${encodeURIComponent(slug)}/admin/billing`,
      category: "PAYMENT",
      data: {
        hostelSlug: slug,
        invoiceNumber: invoice.invoiceNumber,
        subscriptionInvoiceId: String(invoice._id),
        // The type every installed app already opens on Billing.
        type: PLAN_DUE_NOTIFICATION_TYPE,
      },
      hostelId: String(main),
      priority: "NORMAL",
      userId: String(hostel.ownerId),
    });
    done.told = true;
  }

  const to = invoice.billedTo?.email;

  if (to && (await claimNotice(invoice._id, "email", offset, now))) {
    const attachments = await attach("invoice", invoice.invoiceNumber);
    const days = hostelDaysBetween(now, end);
    const sent = await sendEmail({
      hostelId: String(main),
      ours: true,
      ...nativeBrandingDueEmail({
        amountDue: outstanding,
        attached: attachments.length > 0,
        daysLeft: Math.max(0, days),
        ended: days < 0,
        endsOn: formatEmailDate(end) ?? "",
        hostelName: hostel.name ?? "",
        invoiceNumber: invoice.invoiceNumber,
        lastDay: formatEmailDate(hostelDayEnd(end, NATIVE_GRACE_DAYS)) ?? "",
        ownerName: invoice.billedTo?.name,
        payUrl: hostelBillingUrl(slug),
      }),
      attachments,
      to,
    });

    if (sent.sent) done.told = true;
  }

  return done;
}
