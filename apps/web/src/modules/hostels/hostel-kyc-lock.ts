import { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelSubscriptionModel } from "@hostel/db/models/HostelSubscription";

/**
 * What a quick sign-up may not change until its KYC is approved
 * (docs/QUICK_SIGNUP_KYC_TRIAL.md, decision 2).
 *
 * Writes only: an unapproved hostel's own reads are its own empty data, and
 * Home reads across several of these. The phone and the website freeze the
 * same features in their menus; this is what stops a caller who skips them.
 *
 * Kept light — `lib/api-auth.ts` loads it on every request.
 */
export const KYC_REQUIRED_MESSAGE =
  "Please complete your hostel KYC. This opens once our team has approved it.";

const FROZEN = [
  "/api/v1/hostel-admin/attendance",
  "/api/v1/hostel-admin/bookings",
  "/api/v1/hostel-admin/branches",
  "/api/v1/hostel-admin/cook-portal",
  "/api/v1/hostel-admin/cooks",
  "/api/v1/hostel-admin/expenses",
  "/api/v1/hostel-admin/finance",
  "/api/v1/hostel-admin/hostel-referrals",
  "/api/v1/hostel-admin/khata",
  "/api/v1/hostel-admin/move-events",
  "/api/v1/hostel-admin/night-status",
  "/api/v1/hostel-admin/notice-pushes",
  "/api/v1/hostel-admin/notifications",
  "/api/v1/hostel-admin/payments",
  "/api/v1/hostel-admin/referrals",
  "/api/v1/hostel-admin/resident-lookup",
  "/api/v1/hostel-admin/resident-scan",
  "/api/v1/hostel-admin/residents",
  "/api/v1/hostel-admin/stock",
  "/api/v1/hostel-admin/wardens",
  "/api/v1/users/resident-identity",
];

/** Inside a frozen prefix, but part of the KYC itself: rent, payment setup, opening balance. */
const KYC_OWN = [
  "/api/v1/hostel-admin/finance/fee-schedules",
  "/api/v1/hostel-admin/finance/money-rules",
  "/api/v1/hostel-admin/finance/payment-gateways",
  "/api/v1/hostel-admin/finance/payment-profile",
];

const under = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

export function isKycFrozenRequest(method: string, pathname: string) {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  if (KYC_OWN.some((prefix) => under(pathname, prefix))) return false;

  return FROZEN.some((prefix) => under(pathname, prefix));
}

export type KycRecord =
  | { required?: boolean | null; status?: string | null; trialEndsAt?: Date | string | null }
  | null
  | undefined;

/** Locked until approved — only ever true for a quick sign-up. */
export function isKycLocked(kyc: KycRecord) {
  return Boolean(kyc?.required) && kyc?.status !== "APPROVED";
}

export const TRIAL_ENDED_KYC_MESSAGE =
  "Your free trial has ended. Please complete your KYC — once our team approves it, you can get your plan.";

/**
 * The trial is over and the KYC is still not approved: the portal is blocked
 * except for finishing the KYC, and the plan cannot be bought until it is
 * approved (docs/QUICK_SIGNUP_KYC_TRIAL.md).
 */
export function isTrialOverWithoutKyc(kyc: KycRecord, now = new Date()) {
  return isKycLocked(kyc) && Boolean(kyc?.trialEndsAt) && now.getTime() > new Date(kyc!.trialEndsAt!).getTime();
}

/** What such a hostel may still write: its KYC sections, and its plan. */
const OPEN_AFTER_TRIAL = [
  "/api/v1/hostel-admin/billing",
  "/api/v1/hostel-admin/finance/fee-schedules",
  "/api/v1/hostel-admin/finance/money-rules",
  "/api/v1/hostel-admin/finance/payment-gateways",
  "/api/v1/hostel-admin/finance/payment-profile",
  "/api/v1/hostel-admin/food",
  "/api/v1/hostel-admin/kyc",
  // A hostel past its trial owes nothing and may decide to go (docs/HOSTEL_LEAVE_PLATFORM.md).
  "/api/v1/hostel-admin/leave",
  "/api/v1/hostel-admin/payout-account",
  "/api/v1/hostel-admin/profile",
  "/api/v1/hostel-admin/room-types",
  "/api/v1/hostel-admin/rooms",
  "/api/v1/hostel-admin/settings",
  "/api/v1/hostel-admin/subscription",
];

export const PLAN_OVER_LIMIT_MESSAGE =
  "Your hostel is over its free plan's limits, so the portal is read-only. Upgrade your plan, or check residents out or remove staff to get back within them.";

/** What brings a hostel back within its caps: a move-out, a status change, removing a resident, warden or cook. */
const REDUCES_USAGE = [
  /^\/api\/v1\/hostel-admin\/residents\/[^/]+\/(move-out|status)$/,
  /^\/api\/v1\/hostel-admin\/(residents|wardens|cooks)\/[^/]+$/,
];

/**
 * Writes a free-tier hostel past its over-limit grace may not make: everything
 * under hostel-admin except its plan, KYC and settings (as after a trial) and
 * whatever brings it back within its caps.
 */
export function isBlockedWhileOverLimit(method: string, pathname: string) {
  if (!isBlockedAfterTrial(method, pathname)) return false;

  return !REDUCES_USAGE.some((pattern, index) => pattern.test(pathname) && (index === 0 || method === "DELETE"));
}

/** The over-limit clock has run out. **Pure.** */
export function isPlanReadOnly(planLimit: { readOnlyFrom?: Date | string | null } | null | undefined, now = new Date()) {
  return Boolean(planLimit?.readOnlyFrom) && new Date(planLimit!.readOnlyFrom!).getTime() <= now.getTime();
}

export function isBlockedAfterTrial(method: string, pathname: string) {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  if (!under(pathname, "/api/v1/hostel-admin")) return false;

  return !OPEN_AFTER_TRIAL.some((prefix) => under(pathname, prefix));
}

type HostelRef = { _id: Types.ObjectId; parentHostelId?: Types.ObjectId | null; slug?: string };

/**
 * The one hostel a staff account is working in: the `x-hostel-id` header (id
 * or slug) when the caller holds it, else the main hostel — found by kind, not
 * token order, since a claim-back re-grants branches first — else the first.
 * A header naming a hostel the caller does not hold is ignored. **Pure.**
 */
export function pickActiveHostel(requested: string | null | undefined, hostelIds: string[], rows: HostelRef[]) {
  if (hostelIds.length <= 1) return hostelIds;

  const header = requested?.trim();
  const bySlug = header ? rows.find((row) => row.slug === header)?._id.toString() : undefined;
  const chosen = [header, bySlug].find((id) => id && hostelIds.includes(id));
  const main = hostelIds.find((id) => rows.some((row) => row._id.toString() === id && !row.parentHostelId));

  return [chosen ?? main ?? hostelIds[0]!];
}

/**
 * The KYC and trial of the hostel the request works in (`requested` is its
 * `x-hostel-id`), for `/auth/me` — the frozen menus, the KYC screen's status
 * line and the congratulations sheet all read it. `null` unless that hostel
 * came through the quick sign-up.
 *
 * Each hostel and branch has its own KYC. This used to answer with whichever
 * hostel still owed one, so adding a branch froze an approved main hostel.
 */
export async function kycForAccount(hostelIds: string[], requested?: string | null) {
  const ids = hostelIds.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));

  if (ids.length === 0) return null;

  await connectToDatabase();

  const rows = await HostelModel.find({ _id: { $in: ids }, isDeleted: { $ne: true } })
    .select("kyc name parentHostelId slug")
    .lean<Array<HostelRef & {
      kyc?: { note?: string | null; required?: boolean; status?: string | null; submittedAt?: Date | null };
      name?: string;
    }>>();
  const live = hostelIds.filter((id) => rows.some((row) => row._id.toString() === id));
  const [activeId] = pickActiveHostel(requested, live, rows);
  const hostel = rows.find((row) => row._id.toString() === activeId);

  if (!hostel?.kyc?.required) return null;

  const subscription = await HostelSubscriptionModel.findOne({ hostelId: hostel._id })
    .select("trialDays trialEndsAt")
    .lean<{ trialDays?: number | null; trialEndsAt?: Date | null } | null>();

  return {
    hostelId: hostel._id.toString(),
    hostelName: hostel.name ?? "",
    locked: isKycLocked(hostel.kyc),
    note: hostel.kyc.status === "REJECTED" ? (hostel.kyc.note ?? null) : null,
    status: (hostel.kyc.status ?? "DRAFT") as "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED",
    submittedAt: hostel.kyc.submittedAt ? hostel.kyc.submittedAt.toISOString() : null,
    trialDays: subscription?.trialDays ?? null,
    trialEndsAt: subscription?.trialEndsAt ? subscription.trialEndsAt.toISOString() : null,
  };
}
