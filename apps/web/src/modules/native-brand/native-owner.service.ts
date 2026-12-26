import "server-only";

import type { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { billingHostelId } from "@/modules/billing/billing-hostel";
import { outstandingFor, type InvoiceRecord } from "@/modules/billing/subscription.service";
import { type NativeBrandRow, nativeTestOver } from "@/modules/native-brand/native-brand.service";
import { getSiteConfigSection } from "@/modules/platform-config/site-config.service";
import { AppReleaseModel } from "@hostel/db/models/AppRelease";
import { FeedbackModel } from "@hostel/db/models/Feedback";
import { HostelModel } from "@hostel/db/models/Hostel";
import { NativeBrandModel } from "@hostel/db/models/NativeBrand";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { SubscriptionPaymentModel } from "@hostel/db/models/SubscriptionPayment";
import { UserModel } from "@hostel/db/models/User";
import { hostelDaysBetween } from "@hostel/shared/calendar/bs";
import { DEFAULT_NATIVE_PRICE, hasNativePart, NATIVE_BILL_KINDS, type NativeChange, nativeHalf, nativePackagePrice, nativePartsOf, type NativeRequest, nativeStatus, type NativeWork } from "@hostel/shared/plans/native-brand";

/**
 * Where the owner's Native Branding stands, or what one costs. Go:
 * `nativebranding/owner.go`, which also takes the changes; the standby only shows it and
 * takes a payment.
 */
type Said = { at: Date; text: string };
type Row = NativeBrandRow & {
  brand?: { iconAssetId?: Types.ObjectId | null };
  offer?: (Omit<NativeChange, "agreed" | "at"> & { agreedAt?: Date | null; at: Date }) | null;
  problem?: Said | null;
  setupFirst?: number | null;
  updates?: Said[];
  mail?: { records?: { name: string; ok?: boolean; priority?: number; type: string; value: string }[] };
};

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;

export async function ownerNativeBranding(hostelId: string, now = new Date()) {
  await connectToDatabase();
  const main = await billingHostelId(hostelId);
  const [hostel, row, asked] = await Promise.all([
    HostelModel.findById(main).select("name").lean<{ name: string } | null>(),
    NativeBrandModel.findOne({ hostelId: main }).lean<Row | null>(),
    FeedbackModel.findOne({ hostelId: main, kind: "SALES", nativePackage: { $exists: true }, status: { $ne: "DONE" } })
      .sort({ createdAt: -1 })
      .lean<{ createdAt: Date; nativePackage: Omit<NativeRequest, "sentAt"> } | null>(),
  ]);
  const price = row?.price ?? nativePackagePrice({ ...DEFAULT_NATIVE_PRICE, ...(await getSiteConfigSection("plans")).native }, null);

  return {
    brand: row ? await ownerView(row, now) : null,
    hostelName: hostel?.name ?? "",
    price,
    // The package they sent us, while it waits.
    ...(asked ? { request: { ...asked.nativePackage, sentAt: asked.createdAt.toISOString() } } : {}),
  };
}

async function ownerView(row: Row, now: Date) {
  const [release, bills, payments, testers] = await Promise.all([
    AppReleaseModel.findOne({ app: row.slug, channel: "REAL", ok: true }).sort({ run: -1 }).lean<{ createdAt: Date; run: number } | null>(),
    openBills(row.hostelId),
    paidBills(row.hostelId),
    UserModel.find({ _id: { $in: row.testers ?? [] } }).select("email name").lean<{ _id: Types.ObjectId; email?: string; name: string }[]>(),
  ]);
  const { agreement, brand, period } = row;
  const status = nativeStatus({ end: period?.end ?? null, offAt: row.offAt ?? null, open: Boolean(row.openAt), payBy: period?.payBy ?? null, stage: row.stage }, now);

  return {
    agreement: agreement?.signedAt ? { refCode: agreement.refCode ?? "", signedAt: iso(agreement.signedAt), signerName: agreement.signerName ?? "" } : null,
    app: { storeUrl: row.android?.storeUrl || null, updatedAt: iso(release?.createdAt), version: release?.run ?? null },
    approved: Boolean(row.approvedAt),
    bills,
    change: row.offer ? { agreed: Boolean(row.offer.agreedAt), at: row.offer.at.toISOString(), once: row.offer.once, package: row.offer.package, price: row.offer.price } : null,
    cycle: period?.cycle ?? null,
    daysLeft: period?.end ? Math.max(0, hostelDaysBetween(now, period.end)) : null,
    end: iso(period?.end),
    graceUntil: iso(status.graceUntil),
    host: row.web?.host || null,
    look: {
      color: brand?.color ?? "",
      iconAssetId: brand?.iconAssetId?.toString() ?? null,
      iconUrl: brand?.iconUrl || null,
      logoAssetId: brand?.logoAssetId?.toString() ?? null,
      logoUrl: brand?.logoUrl || null,
      name: brand?.name ?? "",
      shortName: brand?.shortName ?? "",
      supportEmail: brand?.supportEmail ?? "",
      supportPhone: brand?.supportPhone ?? "",
    },
    mail: { domain: row.mail?.domain ?? "", records: row.mail?.records ?? [], status: row.mail?.status ?? "" },
    offSince: iso(status.offSince),
    parts: nativePartsOf(row.parts),
    /** Switched off by us: paying does not bring it back. */
    paused: Boolean(row.offAt),
    payBy: iso(period?.payBy),
    payments,
    problem: row.problem ? said(row.problem) : null,
    setupFee: row.price?.setup ?? 0,
    setupFirst: Math.min(row.setupFirst ?? nativeHalf(row.price?.setup ?? 0), row.price?.setup ?? 0),
    setupPaid: payments.reduce((sum, one) => sum + (one.kind === "NATIVE_SETUP" ? one.amount : 0), 0),
    start: iso(period?.start),
    state: status.state,
    testEnds: iso(row.testing?.end),
    testOver: nativeTestOver(row, now),
    updates: (row.updates ?? []).map(said).reverse(),
    testers: testers.map(({ _id, email, name }) => ({ email: email ?? null, id: _id.toString(), name })),
    work: workOf(row, Boolean(release)),
  };
}

/** Our work, and what of it is ready. Go: `steps` in `nativebranding/owner.go`. */
function workOf({ android, brand, mail, parts, web }: Row, built: boolean): NativeWork[] {
  const app = hasNativePart(parts, "android");

  return [
    { done: Boolean(brand?.name && brand.shortName && brand.logoUrl && brand.color && brand.supportEmail && brand.supportPhone), key: "look" },
    { done: Boolean(web?.host) && web?.status === "ACTIVE", key: "address" },
    ...(hasNativePart(parts, "mail") ? [{ done: mail?.status === "ACTIVE", key: "mail" }] : []),
    ...(app ? [{ done: built, key: "app" }, { done: Boolean(android?.storeUrl), key: "store" }] : []),
  ];
}

const said = ({ at, text }: Said) => ({ at: at.toISOString(), text });

/** What came in, newest first, each with the bill it was for. */
async function paidBills(main: Types.ObjectId) {
  const bills = await SubscriptionInvoiceModel.find({ hostelId: main, kind: { $in: NATIVE_BILL_KINDS } }).lean<InvoiceRecord[]>();
  const paid = await SubscriptionPaymentModel.find({ invoiceId: { $in: bills.map((bill) => bill._id) }, status: "SETTLED" })
    .sort({ settledAt: -1 })
    .lean<{ amount: number; invoiceId: Types.ObjectId; receiptNumber?: string | null; settledAt?: Date | null }[]>();

  return paid.map(({ amount, invoiceId, receiptNumber, settledAt }) => {
    const bill = bills.find(({ _id }) => _id.equals(invoiceId))!;

    return { amount, cycle: bill.cycle, invoiceNumber: bill.invoiceNumber, kind: bill.kind, paidAt: iso(settledAt), receiptNumber: receiptNumber ?? "" };
  });
}

async function openBills(main: Types.ObjectId) {
  const bills = [];

  for (const kind of NATIVE_BILL_KINDS) {
    const bill = await SubscriptionInvoiceModel.findOne({ hostelId: main, kind, status: { $in: ["OPEN", "PARTIAL"] } })
      .sort({ createdAt: -1 })
      .lean<(InvoiceRecord & { cycle?: string; dueAt?: Date | null }) | null>();
    if (!bill) continue;

    const [{ outstanding }, waiting] = await Promise.all([
      outstandingFor(bill),
      SubscriptionPaymentModel.countDocuments({ invoiceId: bill._id, status: "IN_REVIEW" }),
    ]);
    bills.push({
      amount: bill.amount,
      amountDue: outstanding,
      cycle: bill.cycle,
      dueAt: iso(bill.dueAt),
      inReview: waiting > 0,
      invoiceNumber: bill.invoiceNumber,
      kind,
      status: bill.status,
    });
  }

  return bills;
}
