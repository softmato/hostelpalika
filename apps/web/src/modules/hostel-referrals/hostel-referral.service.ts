import { Types } from "mongoose";
import type { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { resolveHostelPhotos, type HostelPhoto } from "@/lib/hostel-photos";
import {
  commissionFor,
  describeBonus,
  describeCouponOffer,
  extendByBonus,
  hasBonus,
  hostelCodeCandidates,
  normalizeHostelReferralCode,
  type PlanBonus,
} from "@/modules/hostel-referrals/hostel-referral.rules";
import {
  hostelReferralSettingsSchema,
  type HostelReferralSettings,
  type hostelReferralInviteSchema,
  type partnerCodeCreateSchema,
  type partnerCodeUpdateSchema,
} from "@/modules/hostel-referrals/hostel-referral.validation";
import { createCreatorUser, updateCreatorUser } from "@/modules/creators/creator-login";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { appUrl, sendNotificationEmail } from "@/modules/residents/resident-notify";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelReferralModel } from "@hostel/db/models/HostelReferral";
import { HostelReferralCodeModel } from "@hostel/db/models/HostelReferralCode";
import { HostelSubscriptionModel } from "@hostel/db/models/HostelSubscription";
import { PlatformSettingModel } from "@hostel/db/models/PlatformSetting";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { NOT_PLAN_BILL_KINDS } from "@hostel/shared/plans/native-brand";
import { UserModel } from "@hostel/db/models/User";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { hostelReferralInviteEmail } from "@hostel/shared/email/templates/hostel/hostel-referral-invite";

/**
 * Hostel referrals: a hostel (or a superadmin's marketing partner — a content
 * creator's coupon) hands a new hostel a code.
 *
 * - **Hostel codes**: when the new hostel goes live both sides get extra time.
 * - **Creator coupons** (PARTNER): the new hostel gets the normal trial. Its
 *   perks — extra time and/or a percent off — land on its **first plan
 *   purchase**, and only then does the creator earn, a percent of what was paid
 *   (`settleCouponPurchase`). A trial that never buys costs us nothing.
 *
 * - Codes: `HostelReferralCode`, one per hostel plus any partner codes.
 * - Uses: `HostelReferral`, one per registered hostel, rewards snapshotted.
 * - Settings: the `hostel-referrals` PlatformSetting (hostel-to-hostel rewards).
 *
 * Nothing is given at registration. The reward lands at go-live
 * (`settleHostelReferrals`, called from `openHostelAfterPayment`), because a
 * registration can still be rejected.
 */

export class HostelReferralError extends Error {
  constructor(
    message: string,
    public errorCode = "HOSTEL_REFERRAL_ERROR",
    public status = 422,
  ) {
    super(message);
  }
}

const SETTINGS_KEY = "hostel-referrals";
/** Invite emails one hostel may send in a day. */
const DAILY_INVITES = 20;

type CodeRecord = {
  _id: Types.ObjectId;
  code: string;
  commissionType: "AMOUNT" | "PERCENT";
  commissionValue: number;
  contact?: string;
  createdAt: Date;
  discountPercent?: number;
  hostelId?: Types.ObjectId | null;
  kind: "HOSTEL" | "PARTNER";
  name?: string;
  note?: string;
  offerDays: number;
  offerMonths: number;
  creatorUserId?: Types.ObjectId | null;
  status: "ACTIVE" | "INACTIVE" | "PENDING";
};

/** The login a creator coupon carries, as the superadmin page shows it. */
type CreatorLogin = { email: string; username: string } | null;

async function creatorLogins(records: CodeRecord[]) {
  const ids = records.map((record) => record.creatorUserId).filter(Boolean);
  const users = ids.length
    ? await UserModel.find({ _id: { $in: ids } }).select("email username").lean<{ _id: Types.ObjectId; email?: string; username?: string }[]>()
    : [];

  return new Map(users.map((user) => [String(user._id), { email: user.email ?? "", username: user.username ?? "" }]));
}

type ReferralRecord = {
  _id: Types.ObjectId;
  code: string;
  codeId: Types.ObjectId;
  commission: {
    amount: number;
    paidAt?: Date | null;
    status: "NONE" | "EARNED" | "PAID";
    type: "AMOUNT" | "PERCENT";
    value: number;
  };
  createdAt: Date;
  kind: "HOSTEL" | "PARTNER";
  liveAt?: Date | null;
  purchaseAmount?: number;
  purchasedAt?: Date | null;
  refereeAppliedAt?: Date | null;
  refereeDiscountPercent?: number;
  refereeHostelId: Types.ObjectId;
  refereeReward: PlanBonus;
  referrerAppliedAt?: Date | null;
  referrerHostelId?: Types.ObjectId | null;
  referrerReward: PlanBonus;
  status: "PENDING" | "LIVE";
};

function objectId(value: string, label = "record") {
  if (!Types.ObjectId.isValid(value)) {
    throw new HostelReferralError(`That ${label} was not found.`, "NOT_FOUND", 404);
  }

  return new Types.ObjectId(value);
}

function registerLink(code: string) {
  return appUrl(`/register-hostel?ref=${encodeURIComponent(code)}`);
}

/** A creator's share link: a clean page with their offer, then registration. */
function couponLink(code: string) {
  return appUrl(`/c/${encodeURIComponent(code)}`);
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

/** Never throws: a bad or missing row falls back to the shipped defaults. */
export async function getHostelReferralSettings(): Promise<HostelReferralSettings> {
  try {
    await connectToDatabase();

    const record = await PlatformSettingModel.findOne({ key: SETTINGS_KEY })
      .lean<{ value?: unknown } | null>();
    const parsed = hostelReferralSettingsSchema.safeParse(record?.value ?? {});

    return parsed.success ? parsed.data : hostelReferralSettingsSchema.parse({});
  } catch {
    return hostelReferralSettingsSchema.parse({});
  }
}

export async function saveHostelReferralSettings(input: unknown, actorId: string) {
  await connectToDatabase();

  const current = await getHostelReferralSettings();
  const next = hostelReferralSettingsSchema.parse({
    ...current,
    ...(typeof input === "object" && input !== null ? input : {}),
  });

  await PlatformSettingModel.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { $set: { key: SETTINGS_KEY, updatedBy: actorId, value: next } },
    { upsert: true },
  );

  return next;
}

/* -------------------------------------------------------------------------- */
/* Codes                                                                      */
/* -------------------------------------------------------------------------- */

/** The hostel's own code, made the first time anyone asks for it. */
export async function getOrCreateHostelCode(hostelId: string) {
  await connectToDatabase();

  const id = objectId(hostelId, "hostel");
  const existing = await HostelReferralCodeModel.findOne({ hostelId: id, kind: "HOSTEL" })
    .select("code")
    .lean<{ code: string } | null>();

  if (existing) {
    return existing.code;
  }

  const hostel = await HostelModel.findById(id).select("name").lean<{ name?: string } | null>();

  if (!hostel) {
    throw new HostelReferralError("That hostel was not found.", "NOT_FOUND", 404);
  }

  for (const code of hostelCodeCandidates(hostel.name ?? "", id.toString())) {
    try {
      await HostelReferralCodeModel.create({ code, hostelId: id, kind: "HOSTEL" });

      return code;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) {
        throw error;
      }

      // Either the code is taken (try a longer one) or a parallel request just
      // made this hostel's code (read it back).
      const raced = await HostelReferralCodeModel.findOne({ hostelId: id, kind: "HOSTEL" })
        .select("code")
        .lean<{ code: string } | null>();

      if (raced) {
        return raced.code;
      }
    }
  }

  throw new HostelReferralError("Could not make a referral code. Try again.");
}

export type ResolvedReferralCode = {
  code: string;
  codeId: Types.ObjectId;
  commission: { type: "AMOUNT" | "PERCENT"; value: number };
  from: string;
  kind: "HOSTEL" | "PARTNER";
  refereeDiscountPercent: number;
  refereeReward: PlanBonus;
  referrerHostelId: Types.ObjectId | null;
  referrerOwnerId: Types.ObjectId | null;
  referrerReward: PlanBonus;
};

/** A live code and what it gives, or a 422 the registration form can show. */
export async function resolveHostelReferralCode(raw: string): Promise<ResolvedReferralCode> {
  await connectToDatabase();

  const code = normalizeHostelReferralCode(raw);
  const invalid = new HostelReferralError(
    "That referral code is not valid. Check it, or carry on with a normal registration.",
    "REFERRAL_CODE_INVALID",
  );

  if (code.length < 4) {
    throw invalid;
  }

  const record = await HostelReferralCodeModel.findOne({ code, status: "ACTIVE" }).lean<CodeRecord | null>();

  if (!record) {
    throw invalid;
  }

  if (record.kind === "PARTNER") {
    return {
      code: record.code,
      codeId: record._id,
      commission: { type: record.commissionType, value: record.commissionValue },
      from: record.name ?? "",
      kind: "PARTNER",
      refereeDiscountPercent: record.discountPercent ?? 0,
      refereeReward: { days: record.offerDays, months: record.offerMonths },
      referrerHostelId: null,
      referrerOwnerId: null,
      referrerReward: { days: 0, months: 0 },
    };
  }

  const [settings, hostel] = await Promise.all([
    getHostelReferralSettings(),
    HostelModel.findOne({ _id: record.hostelId, isDeleted: { $ne: true } })
      .select("name ownerId")
      .lean<{ _id: Types.ObjectId; name?: string; ownerId?: Types.ObjectId } | null>(),
  ]);

  if (!hostel) {
    throw invalid;
  }

  if (!settings.enabled) {
    throw new HostelReferralError(
      "Hostel referral codes are paused right now. Carry on with a normal registration.",
      "REFERRAL_PAUSED",
    );
  }

  return {
    code: record.code,
    codeId: record._id,
    commission: { type: "AMOUNT", value: 0 },
    from: hostel.name ?? "",
    kind: "HOSTEL",
    refereeDiscountPercent: 0,
    refereeReward: settings.referee,
    referrerHostelId: hostel._id,
    referrerOwnerId: hostel.ownerId ?? null,
    referrerReward: settings.referrer,
  };
}

/** What the registration form shows once a code checks out. */
export async function previewHostelReferralCode(raw: string) {
  const resolved = await resolveHostelReferralCode(raw);

  // A hostel's code shows the hostel itself: its first exterior photo.
  const referrer = resolved.referrerHostelId
    ? await HostelModel.findById(resolved.referrerHostelId)
        .select("photos")
        .lean<{ photos?: HostelPhoto[] } | null>()
    : null;
  // A creator's coupon shows the creator: the photo on their account.
  const coupon =
    resolved.kind === "PARTNER"
      ? await HostelReferralCodeModel.findById(resolved.codeId)
          .select("creatorUserId")
          .lean<{ creatorUserId?: Types.ObjectId | null } | null>()
      : null;
  const creator = coupon?.creatorUserId
    ? await UserModel.findById(coupon.creatorUserId).select("image").lean<{ image?: string | null } | null>()
    : null;

  return {
    code: resolved.code,
    coverUrl: creator?.image ?? resolveHostelPhotos(referrer?.photos, "EXTERIOR")[0]?.url ?? null,
    discountPercent: resolved.refereeDiscountPercent,
    from: resolved.from,
    kind: resolved.kind,
    reward: resolved.refereeReward,
    // A creator coupon's perks wait for the first plan, and the words say so.
    rewardText:
      resolved.kind === "PARTNER"
        ? describeCouponOffer({ bonus: resolved.refereeReward, discountPercent: resolved.refereeDiscountPercent })
        : describeBonus(resolved.refereeReward),
  };
}

/** Called by the public registration, after the hostel exists. */
export async function recordHostelReferral(
  resolved: ResolvedReferralCode,
  refereeHostelId: Types.ObjectId,
) {
  await HostelReferralModel.create({
    code: resolved.code,
    codeId: resolved.codeId,
    commission: { ...resolved.commission, amount: 0, status: "NONE" },
    kind: resolved.kind,
    refereeDiscountPercent: resolved.refereeDiscountPercent,
    refereeHostelId,
    refereeReward: resolved.refereeReward,
    referrerHostelId: resolved.referrerHostelId,
    referrerReward: resolved.referrerReward,
  });
}

/* -------------------------------------------------------------------------- */
/* Go-live                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Adds extra time to a running plan. `false` when it cannot yet: no running
 * period, or a plan bill is open.
 *
 * ponytail: an open bill defers the bonus until it is paid, because its
 * printed service period is fixed at issue and `startPlanPeriod` would treat a
 * period already past it as paid. Shift open invoices' periods if owners mind
 * paying before the bonus lands.
 */
async function addPlanBonus(hostelId: Types.ObjectId, bonus: PlanBonus, reason: string) {
  const subscription = await HostelSubscriptionModel.findOne({ hostelId })
    .select("_id currentPeriodEnd freeUntil lifetimeSince status")
    .lean<{
      _id: Types.ObjectId;
      currentPeriodEnd?: Date | null;
      freeUntil?: Date | null;
      lifetimeSince?: Date | null;
      status?: string;
    } | null>();

  if (!subscription?.currentPeriodEnd || subscription.status !== "ACTIVE") {
    return false;
  }

  // A lifetime plan has no end to push back, and its period end is past the
  // Bikram Sambat range `extendByBonus` counts in.
  if (subscription.lifetimeSince) {
    return false;
  }

  const openBill = await SubscriptionInvoiceModel.exists({
    kind: { $nin: [...NOT_PLAN_BILL_KINDS, "ADDON"] },
    status: { $in: ["OPEN", "PARTIAL"] },
    subscriptionId: subscription._id,
  });

  if (openBill) {
    return false;
  }

  const end = extendByBonus(subscription.currentPeriodEnd, bonus);
  // Keeps the first bill after free months at the price agreed at sign-up
  // (`raiseDueRenewals` compares the two).
  const stillFree =
    subscription.freeUntil?.getTime() === subscription.currentPeriodEnd.getTime();

  const result = await HostelSubscriptionModel.updateOne(
    { _id: subscription._id, currentPeriodEnd: subscription.currentPeriodEnd },
    { $set: { currentPeriodEnd: end, ...(stillFree ? { freeUntil: end } : {}) } },
  );

  if (result.modifiedCount === 0) {
    return false;
  }

  await AuditLogModel.create({
    action: "SUBSCRIPTION_REFERRAL_BONUS_ADDED",
    actorType: "SYSTEM",
    entityId: subscription._id.toString(),
    entityType: "HostelSubscription",
    hostelId,
    metadata: { ...bonus, from: subscription.currentPeriodEnd.toISOString(), reason, to: end.toISOString() },
  });

  return true;
}

/** Claims a side, adds its time, and hands the claim back if the time could not go on yet. */
async function applySide(row: ReferralRecord, side: "referee" | "referrer") {
  const field = side === "referee" ? "refereeAppliedAt" : "referrerAppliedAt";
  const hostelId = side === "referee" ? row.refereeHostelId : row.referrerHostelId;
  const reward = side === "referee" ? row.refereeReward : row.referrerReward;

  if (!hostelId) {
    return;
  }

  const claim = await HostelReferralModel.updateOne(
    { _id: row._id, [field]: null },
    { $set: { [field]: new Date() } },
  );

  if (claim.modifiedCount === 0 || !hasBonus(reward)) {
    return;
  }

  if (!(await addPlanBonus(hostelId, reward, `referral:${row.code}:${side}`))) {
    await HostelReferralModel.updateOne({ _id: row._id }, { $set: { [field]: null } });
  }
}

/**
 * Runs each time a hostel goes live or pays its plan in full. Marks its own
 * referral live (commission, the referrer's bell) and adds any extra time
 * still owed to it on either side. Idempotent; never throws past its caller's
 * try.
 */
export async function settleHostelReferrals(hostelId: Types.ObjectId | string) {
  await connectToDatabase();

  const id = new Types.ObjectId(String(hostelId));
  const justLive = await HostelReferralModel.findOneAndUpdate(
    { refereeHostelId: id, status: "PENDING" },
    { $set: { liveAt: new Date(), status: "LIVE" } },
    { new: true },
  ).lean<ReferralRecord | null>();

  if (justLive) {
    await onReferralLive(justLive);
  }

  const owed = await HostelReferralModel.find({
    $or: [
      { refereeAppliedAt: null, refereeHostelId: id },
      { referrerAppliedAt: null, referrerHostelId: id },
      ...(justLive ? [{ _id: justLive._id }] : []),
    ],
    status: "LIVE",
  }).lean<ReferralRecord[]>();

  for (const row of owed) {
    // A creator coupon's time waits for the first plan purchase (`settleCouponPurchase`).
    if (!row.refereeAppliedAt && (row.kind !== "PARTNER" || row.purchasedAt)) {
      await applySide(row, "referee");
    }

    if (row.referrerHostelId && !row.referrerAppliedAt) {
      await applySide(row, "referrer");
    }
  }
}

async function onReferralLive(row: ReferralRecord) {
  // A creator's commission is earned on the first plan purchase, not here.
  if (!row.referrerHostelId) {
    return;
  }

  const [referee, referrer] = await Promise.all([
    HostelModel.findById(row.refereeHostelId).select("name").lean<{ name?: string } | null>(),
    HostelModel.findById(row.referrerHostelId).select("ownerId").lean<{ ownerId?: Types.ObjectId } | null>(),
  ]);
  const bonus = describeBonus(row.referrerReward);

  if (referrer?.ownerId) {
    await createInAppNotification({
      body: `${referee?.name ?? "A hostel"} went live with your referral code.${bonus ? ` ${bonus} is added to your plan.` : ""}`,
      category: "billing",
      data: { type: "HOSTEL_REFERRAL_LIVE" },
      hostelId: row.referrerHostelId.toString(),
      title: "A hostel joined with your code",
      userId: referrer.ownerId.toString(),
    }).catch(() => {});
  }
}

/**
 * The hostel's first paid plan, settled in full: a creator coupon's perks and
 * commission land now. The discount was already taken off the invoice when it
 * was raised (`withCoupon` in subscription.service); this adds the extra time
 * on the period just bought, and earns the creator their share of `paid`.
 * Claimed once by `purchasedAt`; never throws past its caller's try.
 */
export async function settleCouponPurchase(hostelId: Types.ObjectId | string, paid: number) {
  await connectToDatabase();

  const id = new Types.ObjectId(String(hostelId));
  const now = new Date();
  const row = await HostelReferralModel.findOneAndUpdate(
    { kind: "PARTNER", purchasedAt: null, refereeHostelId: id },
    { $set: { purchaseAmount: paid, purchasedAt: now } },
    { new: true },
  ).lean<ReferralRecord | null>();

  if (!row) {
    return;
  }

  // Paying counts as live for a hostel that bought before its approval landed.
  if (row.status === "PENDING") {
    await HostelReferralModel.updateOne({ _id: row._id, status: "PENDING" }, { $set: { liveAt: now, status: "LIVE" } });
  }

  if (row.commission.status === "NONE" && row.commission.value > 0) {
    const amount = commissionFor(row.commission, paid);

    if (amount > 0) {
      await HostelReferralModel.updateOne(
        { _id: row._id, "commission.status": "NONE" },
        { $set: { "commission.amount": amount, "commission.status": "EARNED" } },
      );
    }
  }

  if (!row.refereeAppliedAt) {
    await applySide(row, "referee");
  }
}

/* -------------------------------------------------------------------------- */
/* Hostel side                                                                */
/* -------------------------------------------------------------------------- */

async function hostelNames(ids: Types.ObjectId[]) {
  const hostels = await HostelModel.find({ _id: { $in: ids } })
    .select("name")
    .lean<{ _id: Types.ObjectId; name?: string }[]>();

  return new Map(hostels.map((hostel) => [hostel._id.toString(), hostel.name ?? ""]));
}

/** Invite hostels: the code, the link, what each side gets, and who used it. */
export async function getHostelInviteOverview(hostelId: string) {
  const [code, settings] = await Promise.all([
    getOrCreateHostelCode(hostelId),
    getHostelReferralSettings(),
  ]);

  const rows = await HostelReferralModel.find({ referrerHostelId: objectId(hostelId) })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean<ReferralRecord[]>();
  const names = await hostelNames(rows.map((row) => row.refereeHostelId));

  return {
    code,
    enabled: settings.enabled,
    link: registerLink(code),
    referrals: rows.map((row) => ({
      createdAt: row.createdAt.toISOString(),
      hostelName: names.get(row.refereeHostelId.toString()) || "A hostel",
      id: row._id.toString(),
      liveAt: row.liveAt?.toISOString() ?? null,
      reward: row.referrerReward,
      rewardAdded: Boolean(row.referrerAppliedAt),
      rewardText: describeBonus(row.referrerReward),
      status: row.status,
    })),
    theyGet: { ...settings.referee, text: describeBonus(settings.referee) },
    youGet: { ...settings.referrer, text: describeBonus(settings.referrer) },
  };
}

export async function sendHostelInvite(
  hostelId: string,
  input: z.infer<typeof hostelReferralInviteSchema>,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const id = objectId(hostelId, "hostel");
  const settings = await getHostelReferralSettings();

  if (!settings.enabled) {
    throw new HostelReferralError("Hostel referrals are paused right now.", "REFERRAL_PAUSED");
  }

  const sentToday = await AuditLogModel.countDocuments({
    action: "HOSTEL_REFERRAL_INVITE_SENT",
    createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    hostelId: id,
  });

  if (sentToday >= DAILY_INVITES) {
    throw new HostelReferralError(
      `You can send ${DAILY_INVITES} invites a day. Share the link instead.`,
      "INVITE_LIMIT",
      429,
    );
  }

  const [code, hostel] = await Promise.all([
    getOrCreateHostelCode(hostelId),
    HostelModel.findById(id).select("name").lean<{ name?: string } | null>(),
  ]);
  const email = hostelReferralInviteEmail({
    code,
    fromHostelName: hostel?.name ?? PLATFORM_NAME,
    inviteeName: input.name,
    link: registerLink(code),
    offer: describeBonus(settings.referee),
    platformName: PLATFORM_NAME,
  });

  const sent = await sendNotificationEmail({
    ours: true,
    action: "hostel_referral_invite",
    category: email.category, html: email.html,
    subject: email.subject,
    to: input.email,
  });

  if (!sent) {
    throw new HostelReferralError("The invite could not be sent. Try again.", "INVITE_FAILED", 502);
  }

  await AuditLogModel.create({
    action: "HOSTEL_REFERRAL_INVITE_SENT",
    actorId: principal.userId,
    entityId: id.toString(),
    entityType: "Hostel",
    hostelId: id,
    metadata: { email: input.email },
  });

  return { sentTo: input.email };
}

/* -------------------------------------------------------------------------- */
/* Platform side                                                              */
/* -------------------------------------------------------------------------- */

type CodeStats = { commission: number; live: number; paid: number; purchased: number; registered: number };

function serializeCode(record: CodeRecord, stats?: CodeStats, creator: CreatorLogin = null) {
  const bonus = { days: record.offerDays, months: record.offerMonths };

  return {
    code: record.code,
    commissionType: record.commissionType,
    commissionValue: record.commissionValue,
    contact: record.contact ?? "",
    createdAt: record.createdAt.toISOString(),
    creator,
    discountPercent: record.discountPercent ?? 0,
    id: record._id.toString(),
    link: couponLink(creator?.username || record.code),
    name: record.name ?? "",
    note: record.note ?? "",
    offerDays: record.offerDays,
    offerMonths: record.offerMonths,
    offerText: describeCouponOffer({ bonus, discountPercent: record.discountPercent ?? 0 }),
    stats: stats ?? { commission: 0, live: 0, paid: 0, purchased: 0, registered: 0 },
    status: record.status,
  };
}

export async function getPlatformReferralOverview() {
  await connectToDatabase();

  const [settings, partnerCodes, stats, rows] = await Promise.all([
    getHostelReferralSettings(),
    HostelReferralCodeModel.find({ kind: "PARTNER" }).sort({ createdAt: -1 }).lean<CodeRecord[]>(),
    HostelReferralModel.aggregate<{
      _id: Types.ObjectId;
      commission: number;
      live: number;
      paid: number;
      purchased: number;
      registered: number;
    }>([
      {
        $group: {
          _id: "$codeId",
          commission: { $sum: "$commission.amount" },
          live: { $sum: { $cond: [{ $eq: ["$status", "LIVE"] }, 1, 0] } },
          paid: {
            $sum: { $cond: [{ $eq: ["$commission.status", "PAID"] }, "$commission.amount", 0] },
          },
          purchased: { $sum: { $cond: [{ $gt: ["$purchasedAt", null] }, 1, 0] } },
          registered: { $sum: 1 },
        },
      },
    ]),
    // ponytail: newest 200 only; page by createdAt when the list outgrows it.
    HostelReferralModel.find().sort({ createdAt: -1 }).limit(200).lean<ReferralRecord[]>(),
  ]);

  // The group key is not a stat (it was sent to the page as `stats._id`), and a
  // referral with no code groups under null, which has no toString.
  const statsByCode = new Map(
    stats.flatMap(({ _id, ...row }) => (_id ? [[_id.toString(), row] as const] : [])),
  );
  const logins = await creatorLogins(partnerCodes);
  const codeNames = new Map(partnerCodes.map((code) => [code._id.toString(), code.name ?? ""]));
  const names = await hostelNames(
    rows.flatMap((row) => [row.refereeHostelId, ...(row.referrerHostelId ? [row.referrerHostelId] : [])]),
  );

  return {
    partnerCodes: partnerCodes.map((code) =>
      serializeCode(code, statsByCode.get(code._id.toString()), logins.get(String(code.creatorUserId)) ?? null),
    ),
    referrals: rows.map((row) => ({
      code: row.code,
      commission: {
        amount: row.commission.amount,
        paidAt: row.commission.paidAt?.toISOString() ?? null,
        status: row.commission.status,
      },
      createdAt: row.createdAt.toISOString(),
      from:
        row.kind === "PARTNER"
          ? codeNames.get(row.codeId.toString()) || "Partner"
          : names.get(row.referrerHostelId?.toString() ?? "") || "A hostel",
      hostelName: names.get(row.refereeHostelId.toString()) || "A hostel",
      id: row._id.toString(),
      kind: row.kind,
      liveAt: row.liveAt?.toISOString() ?? null,
      purchasedAt: row.purchasedAt?.toISOString() ?? null,
      refereeReward: describeBonus(row.refereeReward),
      referrerReward: describeBonus(row.referrerReward),
      status: row.status,
    })),
    settings,
    totals: {
      commissionOwed: stats.reduce((sum, row) => sum + row.commission - row.paid, 0),
      live: rows.filter((row) => row.status === "LIVE").length,
      registered: stats.reduce((sum, row) => sum + row.registered, 0),
    },
  };
}

export async function uniquePartnerCode(name: string) {
  const letters = normalizeHostelReferralCode(name).replace(/[0-9]/g, "").slice(0, 5) || "HP";

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = `${letters}${Math.floor(1000 + Math.random() * 9000)}`;

    if (!(await HostelReferralCodeModel.exists({ code }))) {
      return code;
    }
  }

  throw new HostelReferralError("Could not make a free code. Type one instead.");
}

export async function createPartnerCode(
  input: z.infer<typeof partnerCodeCreateSchema>,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const code = input.code ? normalizeHostelReferralCode(input.code) : await uniquePartnerCode(input.name);

  if (code.length < 4) {
    throw new HostelReferralError("A code needs at least 4 letters or numbers.");
  }

  if (await HostelReferralCodeModel.exists({ code })) {
    throw new HostelReferralError(`${code} is already in use. Pick another.`, "CODE_TAKEN", 409);
  }

  // The creator's login, handed over with the coupon: a superadmin vouches for it.
  const creator =
    input.username && input.password
      ? await createCreatorUser({
          email: input.email,
          name: input.name,
          password: input.password,
          username: input.username,
          verified: true,
        })
      : null;

  const record = await HostelReferralCodeModel.create({
    code,
    commissionType: input.commissionType,
    commissionValue: input.commissionValue,
    contact: input.contact ?? "",
    createdBy: principal.userId,
    creatorUserId: creator?._id ?? null,
    discountPercent: input.discountPercent,
    kind: "PARTNER",
    name: input.name,
    note: input.note ?? "",
    offerDays: input.offerDays,
    offerMonths: input.offerMonths,
  });

  return serializeCode(
    record.toObject() as CodeRecord,
    undefined,
    creator ? { email: creator.email ?? "", username: input.username ?? "" } : null,
  );
}

export async function updatePartnerCode(
  codeId: string,
  input: z.infer<typeof partnerCodeUpdateSchema>,
) {
  await connectToDatabase();

  const current = await HostelReferralCodeModel.findOne({ _id: objectId(codeId, "code"), kind: "PARTNER" })
    .lean<CodeRecord | null>();

  if (!current) {
    throw new HostelReferralError("That code was not found.", "NOT_FOUND", 404);
  }

  const commissionType = input.commissionType ?? current.commissionType;
  const commissionValue = input.commissionValue ?? current.commissionValue;

  if (commissionType === "PERCENT" && commissionValue > 100) {
    throw new HostelReferralError("A percent commission is 100 at most.");
  }

  const { email, password, username, ...fields } = input;
  let creatorUserId = current.creatorUserId ?? null;

  if (creatorUserId) {
    await updateCreatorUser(creatorUserId, { email, password, username });
  } else if (username && password) {
    const creator = await createCreatorUser({
      email,
      name: fields.name ?? current.name ?? username,
      password,
      username,
      verified: true,
    });

    creatorUserId = creator._id as Types.ObjectId;
  } else if (username || password) {
    throw new HostelReferralError("A login needs both a username and a password.");
  }

  const record = await HostelReferralCodeModel.findByIdAndUpdate(
    current._id,
    { $set: { ...fields, creatorUserId } },
    { new: true },
  ).lean<CodeRecord | null>();

  // A renamed coupon renames its creator: the portal and the coupon show one name.
  if (creatorUserId && fields.name) {
    await UserModel.updateOne({ _id: creatorUserId }, { $set: { name: fields.name } });
  }

  const logins = await creatorLogins([record as CodeRecord]);

  return serializeCode(record as CodeRecord, undefined, logins.get(String(creatorUserId)) ?? null);
}

export async function markCommissionPaid(referralId: string, principal: ApiPrincipal) {
  await connectToDatabase();

  const result = await HostelReferralModel.updateOne(
    { _id: objectId(referralId, "referral"), "commission.status": "EARNED" },
    { $set: { "commission.paidAt": new Date(), "commission.status": "PAID" } },
  );

  if (result.modifiedCount === 0) {
    throw new HostelReferralError("There is no unpaid commission on that referral.", "NOTHING_OWED", 409);
  }

  await AuditLogModel.create({
    action: "HOSTEL_REFERRAL_COMMISSION_PAID",
    actorId: principal.userId,
    entityId: referralId,
    entityType: "HostelReferral",
  });

  return { id: referralId };
}
