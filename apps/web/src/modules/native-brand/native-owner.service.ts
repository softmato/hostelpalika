import "server-only";

import type { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { billingHostelId } from "@/modules/billing/billing-hostel";
import { outstandingFor, type InvoiceRecord } from "@/modules/billing/subscription.service";
import type { NativeBrandRow } from "@/modules/native-brand/native-brand.service";
import { getSiteConfigSection } from "@/modules/platform-config/site-config.service";
import { AppReleaseModel } from "@hostel/db/models/AppRelease";
import { FeedbackModel } from "@hostel/db/models/Feedback";
import { HostelModel } from "@hostel/db/models/Hostel";
import { NativeBrandModel } from "@hostel/db/models/NativeBrand";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { SubscriptionPaymentModel } from "@hostel/db/models/SubscriptionPayment";
import { hostelDaysBetween } from "@hostel/shared/calendar/bs";
import { DEFAULT_NATIVE_PRICE, NATIVE_BILL_KINDS, nativePartsOf, type NativeRequest, nativeStatus } from "@hostel/shared/plans/native-brand";

/**
 * Where the owner's Native Branding stands, or what one costs. Go:
 * `nativebranding/owner.go`, which also takes the changes; the standby only shows it and
 * takes a payment.
 */
type Row = NativeBrandRow & {
  agreement?: { refCode?: string | null; signedAt?: Date | null; signerName?: string | null };
  brand?: { iconAssetId?: Types.ObjectId | null };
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
  const { parts: _, ...list } = (await getSiteConfigSection("plans")).native ?? DEFAULT_NATIVE_PRICE;
  const price = row?.price ?? list;

  return {
    brand: row ? await ownerView(row, now) : null,
    hostelName: hostel?.name ?? "",
    price,
    // The package they sent us, while it waits.
    ...(asked ? { request: { ...asked.nativePackage, sentAt: asked.createdAt.toISOString() } } : {}),
  };
}

async function ownerView(row: Row, now: Date) {
  const [release, bills] = await Promise.all([
    AppReleaseModel.findOne({ app: row.slug, channel: "REAL", ok: true }).sort({ run: -1 }).lean<{ createdAt: Date; run: number } | null>(),
    openBills(row.hostelId),
  ]);
  const { agreement, brand, period } = row;
  const status = nativeStatus({ end: period?.end ?? null, offAt: row.offAt ?? null, stage: row.stage }, now);

  return {
    agreement: agreement?.signedAt ? { refCode: agreement.refCode ?? "", signedAt: iso(agreement.signedAt), signerName: agreement.signerName ?? "" } : null,
    app: { storeUrl: row.android?.storeUrl || null, updatedAt: iso(release?.createdAt), version: release?.run ?? null },
    bills,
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
    start: iso(period?.start),
    state: status.state,
  };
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
