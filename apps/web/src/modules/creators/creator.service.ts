import { Types } from "mongoose";
import { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { dispatchVerificationEmail } from "@/modules/auth/auth.service";
import { createCreatorUser, CreatorError, creatorUsernameSchema, assertUsernameFree } from "@/modules/creators/creator-login";
import { describeCouponOffer, normalizeHostelReferralCode } from "@/modules/hostel-referrals/hostel-referral.rules";
import { previewHostelReferralCode, uniquePartnerCode } from "@/modules/hostel-referrals/hostel-referral.service";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { appUrl } from "@/modules/residents/resident-notify";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { CreatorWithdrawalModel } from "@hostel/db/models/CreatorWithdrawal";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelReferralModel } from "@hostel/db/models/HostelReferral";
import { HostelReferralCodeModel } from "@hostel/db/models/HostelReferralCode";
import { UserModel } from "@hostel/db/models/User";
import { signupSchema } from "@hostel/shared/schemas/auth.schema";
import { Role } from "@hostel/shared/types/roles";

/**
 * Creators: content creators who share a coupon (a PARTNER code) and earn when
 * a hostel that used it buys its first plan (`settleCouponPurchase`). Their
 * portal is `/creator`; their public page is `/c/username`.
 */

export const creatorSignupSchema = signupSchema.extend({
  /** Where they post: a channel or page link, so a superadmin can judge the sign-up. */
  contact: z.string().trim().max(160).optional(),
  username: creatorUsernameSchema,
});

export const creatorPayoutSchema = z
  .object({
    accountName: z.string().trim().min(2, "Enter the account holder's name.").max(120),
    accountNumber: z.string().trim().min(5, "Enter the eSewa ID, Khalti ID or account number.").max(40),
    bankName: z.string().trim().max(120).optional(),
    method: z.enum(["ESEWA", "KHALTI", "BANK"]),
  })
  .refine((value) => value.method !== "BANK" || Boolean(value.bankName), {
    message: "Enter the bank's name.",
    path: ["bankName"],
  });

/** What a creator may change about themselves; the photo comes from the public image upload. */
export const creatorProfileSchema = z.object({
  name: z.string().trim().min(2, "Name is required.").max(120).optional(),
  photoUrl: z.string().trim().max(500).nullable().optional(),
  username: creatorUsernameSchema.optional(),
});

/** A picture our own public upload made (`public/files/upload`, visibility public). */
export function isOwnPublicImage(url: string) {
  const bucket = process.env.R2_PUBLIC_URL?.replace(/\/+$/, "");

  // The key may carry a storage prefix before public-uploads/.
  return (
    (bucket ? url.startsWith(`${bucket}/`) && url.slice(bucket.length + 1).includes("public-uploads/") : false) ||
    url.startsWith("/uploads/hostel-photos/")
  );
}

export const withdrawalDecisionSchema = z.object({
  note: z.string().trim().max(300).optional(),
  status: z.enum(["PAID", "REJECTED"]),
});

type Payout = { accountName: string; accountNumber: string; bankName?: string; method: "BANK" | "ESEWA" | "KHALTI" };

type CreatorCode = {
  _id: Types.ObjectId;
  code: string;
  commissionType: "AMOUNT" | "PERCENT";
  commissionValue: number;
  discountPercent?: number;
  name?: string;
  offerDays: number;
  offerMonths: number;
  payout?: Payout | null;
  status: "ACTIVE" | "INACTIVE" | "PENDING";
};

type ReferralRow = {
  _id: Types.ObjectId;
  commission: { amount: number; status: "EARNED" | "NONE" | "PAID"; withdrawalId?: Types.ObjectId | null };
  createdAt: Date;
  purchasedAt?: Date | null;
  refereeHostelId: Types.ObjectId;
  status: "LIVE" | "PENDING";
};

type WithdrawalRow = {
  _id: Types.ObjectId;
  amount: number;
  codeId: Types.ObjectId;
  createdAt: Date;
  creatorUserId: Types.ObjectId;
  decidedAt?: Date | null;
  note?: string;
  payout: Payout;
  status: "PAID" | "REJECTED" | "REQUESTED";
};

/** The creator's link: their username, or the code for a login-less coupon. */
export function creatorLink(slug: string) {
  return appUrl(`/c/${encodeURIComponent(slug)}`);
}

function payoutJson(payout?: Payout | null) {
  return payout
    ? {
        accountName: payout.accountName,
        accountNumber: payout.accountNumber,
        bankName: payout.bankName ?? "",
        method: payout.method,
      }
    : null;
}

async function codeOf(principal: ApiPrincipal) {
  await connectToDatabase();

  return HostelReferralCodeModel.findOne({
    creatorUserId: new Types.ObjectId(principal.userId),
    kind: "PARTNER",
  }).lean<CreatorCode | null>();
}

/**
 * A creator's own sign-up: the account (email verified by link, like any
 * sign-up) and a PENDING coupon named after the username, which a superadmin
 * gives an offer and a commission and turns on.
 */
export async function signupCreator(input: z.infer<typeof creatorSignupSchema>) {
  const user = await createCreatorUser({
    email: input.email,
    name: input.name,
    password: input.password,
    username: input.username,
    verified: false,
  });
  const wanted = normalizeHostelReferralCode(input.username);
  const code =
    wanted.length >= 4 && !(await HostelReferralCodeModel.exists({ code: wanted }))
      ? wanted
      : await uniquePartnerCode(input.name);

  await HostelReferralCodeModel.create({
    code,
    contact: input.contact ?? "",
    creatorUserId: user._id,
    kind: "PARTNER",
    name: input.name,
    status: "PENDING",
  });

  await dispatchVerificationEmail(user);

  return { email: user.email as string, username: input.username };
}

/** `/c/slug`: a creator's username, or a coupon code typed into the address. */
export async function previewCreatorPage(slug: string) {
  await connectToDatabase();

  const username = slug.trim().toLowerCase();
  const creator = creatorUsernameSchema.safeParse(username).success
    ? await UserModel.findOne({ isDeleted: { $ne: true }, role: Role.CREATOR, username })
        .select("_id")
        .lean<{ _id: Types.ObjectId } | null>()
    : null;
  const code = creator
    ? await HostelReferralCodeModel.findOne({ creatorUserId: creator._id, kind: "PARTNER" })
        .select("code")
        .lean<{ code: string } | null>()
    : null;

  return previewHostelReferralCode(code?.code ?? slug);
}

/** The creator's portal: their coupon, who used it, what it earned, and their payouts. */
export async function getCreatorDashboard(principal: ApiPrincipal) {
  const [user, code] = await Promise.all([
    UserModel.findById(principal.userId).select("email image name username").lean<{
      email?: string;
      image?: string | null;
      name: string;
      username?: string;
    } | null>(),
    codeOf(principal),
  ]);

  if (!user) {
    throw new CreatorError("Account not found.", "NOT_FOUND", 404);
  }

  const account = { email: user.email ?? "", image: user.image ?? null, name: user.name, username: user.username ?? "" };

  if (!code) {
    return { account, code: null, payout: null, referrals: [], stats: null, withdrawals: [] };
  }

  const [referrals, withdrawals] = await Promise.all([
    // ponytail: newest 500; page them when one creator brings more hostels than that.
    HostelReferralModel.find({ codeId: code._id })
      .sort({ createdAt: -1 })
      .limit(500)
      .select("commission createdAt purchasedAt refereeHostelId status")
      .lean<ReferralRow[]>(),
    CreatorWithdrawalModel.find({ codeId: code._id }).sort({ createdAt: -1 }).limit(50).lean<WithdrawalRow[]>(),
  ]);
  const hostels = await HostelModel.find({ _id: { $in: referrals.map((row) => row.refereeHostelId) } })
    .select("name")
    .lean<{ _id: Types.ObjectId; name?: string }[]>();
  const names = new Map(hostels.map((hostel) => [String(hostel._id), hostel.name ?? "A hostel"]));
  const sum = (rows: ReferralRow[]) => rows.reduce((total, row) => total + row.commission.amount, 0);
  const earned = referrals.filter((row) => row.commission.status === "EARNED");

  return {
    account,
    code: {
      code: code.code,
      commissionType: code.commissionType,
      commissionValue: code.commissionValue,
      discountPercent: code.discountPercent ?? 0,
      link: creatorLink(account.username || code.code),
      offerText: describeCouponOffer({
        bonus: { days: code.offerDays, months: code.offerMonths },
        discountPercent: code.discountPercent ?? 0,
      }),
      status: code.status,
    },
    payout: payoutJson(code.payout),
    referrals: referrals.map((row) => ({
      boughtAt: row.purchasedAt?.toISOString() ?? null,
      commission: { amount: row.commission.amount, status: row.commission.status },
      hostelName: names.get(String(row.refereeHostelId)) ?? "A hostel",
      id: String(row._id),
      joinedAt: row.createdAt.toISOString(),
      status: row.status,
    })),
    stats: {
      available: sum(earned.filter((row) => !row.commission.withdrawalId)),
      earned: sum(referrals.filter((row) => row.commission.status !== "NONE")),
      live: referrals.filter((row) => row.status === "LIVE").length,
      paid: sum(referrals.filter((row) => row.commission.status === "PAID")),
      purchased: referrals.filter((row) => row.purchasedAt).length,
      registered: referrals.length,
      requested: sum(earned.filter((row) => row.commission.withdrawalId)),
    },
    withdrawals: withdrawals.map(withdrawalJson),
  };
}

function withdrawalJson(row: WithdrawalRow) {
  return {
    amount: row.amount,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    id: String(row._id),
    note: row.note ?? "",
    payout: payoutJson(row.payout),
    requestedAt: row.createdAt.toISOString(),
    status: row.status,
  };
}

export async function saveCreatorPayout(principal: ApiPrincipal, input: z.infer<typeof creatorPayoutSchema>) {
  const code = await codeOf(principal);

  if (!code) {
    throw new CreatorError("No coupon is linked to this account yet.", "NO_COUPON", 409);
  }

  await HostelReferralCodeModel.updateOne(
    { _id: code._id },
    {
      $set: {
        payout: {
          accountName: input.accountName,
          accountNumber: input.accountNumber,
          bankName: input.method === "BANK" ? (input.bankName ?? "") : "",
          method: input.method,
        },
      },
    },
  );

  return getCreatorDashboard(principal);
}

/**
 * Asks for everything earned and not yet asked for. The commissions are
 * claimed first (`withdrawalId`), atomically, and the request is for what was
 * claimed, so two taps can never ask for the same money twice.
 */
export async function requestCreatorWithdrawal(principal: ApiPrincipal) {
  const code = await codeOf(principal);

  if (!code) {
    throw new CreatorError("No coupon is linked to this account yet.", "NO_COUPON", 409);
  }

  if (!code.payout) {
    throw new CreatorError("Add where to send your money first.", "PAYOUT_MISSING", 409);
  }

  if (await CreatorWithdrawalModel.exists({ codeId: code._id, status: "REQUESTED" })) {
    throw new CreatorError("You already have a request waiting. It is paid before the next one.", "WITHDRAWAL_OPEN", 409);
  }

  const id = new Types.ObjectId();

  await HostelReferralModel.updateMany(
    { codeId: code._id, "commission.status": "EARNED", "commission.withdrawalId": null },
    { $set: { "commission.withdrawalId": id } },
  );

  const claimed = await HostelReferralModel.find({ "commission.withdrawalId": id })
    .select("commission.amount")
    .lean<{ commission: { amount: number } }[]>();
  const amount = claimed.reduce((total, row) => total + row.commission.amount, 0);

  if (amount <= 0) {
    await HostelReferralModel.updateMany({ "commission.withdrawalId": id }, { $set: { "commission.withdrawalId": null } });
    throw new CreatorError("Nothing to withdraw yet.", "NOTHING_EARNED", 409);
  }

  await CreatorWithdrawalModel.create({
    _id: id,
    amount,
    codeId: code._id,
    creatorUserId: new Types.ObjectId(principal.userId),
    payout: code.payout,
  });

  await AuditLogModel.create({
    action: "CREATOR_WITHDRAWAL_REQUESTED",
    actorId: principal.userId,
    entityId: String(id),
    entityType: "CreatorWithdrawal",
    metadata: { amount, code: code.code },
  });

  return getCreatorDashboard(principal);
}

/** Username (the login and the `/c/` link move with it), full name (the coupon shows it), photo. */
export async function updateCreatorProfile(principal: ApiPrincipal, input: z.infer<typeof creatorProfileSchema>) {
  await connectToDatabase();

  const userId = new Types.ObjectId(principal.userId);
  const set: Record<string, unknown> = {};

  if (input.username) {
    await assertUsernameFree(input.username, userId);
    set.username = input.username;
  }

  if (input.name) {
    set.name = input.name;
  }

  if (input.photoUrl !== undefined) {
    if (input.photoUrl && !isOwnPublicImage(input.photoUrl)) {
      throw new CreatorError("Upload the photo here first.", "PHOTO_INVALID");
    }

    set.image = input.photoUrl || null;
  }

  if (Object.keys(set).length > 0) {
    await UserModel.updateOne({ _id: userId, role: Role.CREATOR }, { $set: set });
  }

  // The coupon carries the creator's name to the registration form.
  if (input.name) {
    await HostelReferralCodeModel.updateOne({ creatorUserId: userId, kind: "PARTNER" }, { $set: { name: input.name } });
  }

  return getCreatorDashboard(principal);
}

/** The superadmin's list: open requests first, then the newest decided. */
export async function listCreatorWithdrawals() {
  await connectToDatabase();

  // ponytail: newest 100; page when payouts outgrow it.
  const rows = await CreatorWithdrawalModel.find({}).sort({ createdAt: -1 }).limit(100).lean<WithdrawalRow[]>();
  const codes = await HostelReferralCodeModel.find({ _id: { $in: rows.map((row) => row.codeId) } })
    .select("code name")
    .lean<{ _id: Types.ObjectId; code: string; name?: string }[]>();
  const byId = new Map(codes.map((code) => [String(code._id), code]));
  const open = rows.filter((row) => row.status === "REQUESTED");

  return [...open, ...rows.filter((row) => row.status !== "REQUESTED")].map((row) => ({
    ...withdrawalJson(row),
    code: byId.get(String(row.codeId))?.code ?? "",
    creatorName: byId.get(String(row.codeId))?.name ?? "",
  }));
}

/** Paid (its commissions become PAID) or turned down (they are freed for the next request). */
export async function decideCreatorWithdrawal(
  withdrawalId: string,
  input: z.infer<typeof withdrawalDecisionSchema>,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  if (!Types.ObjectId.isValid(withdrawalId)) {
    throw new CreatorError("That request was not found.", "NOT_FOUND", 404);
  }

  const id = new Types.ObjectId(withdrawalId);
  const now = new Date();
  const row = await CreatorWithdrawalModel.findOneAndUpdate(
    { _id: id, status: "REQUESTED" },
    { $set: { decidedAt: now, decidedBy: principal.userId, note: input.note ?? "", status: input.status } },
    { new: true },
  ).lean<WithdrawalRow | null>();

  if (!row) {
    throw new CreatorError("That request was already handled.", "WITHDRAWAL_DECIDED", 409);
  }

  await HostelReferralModel.updateMany(
    { "commission.status": "EARNED", "commission.withdrawalId": id },
    input.status === "PAID"
      ? { $set: { "commission.paidAt": now, "commission.status": "PAID" } }
      : { $set: { "commission.withdrawalId": null } },
  );

  await AuditLogModel.create({
    action: input.status === "PAID" ? "CREATOR_WITHDRAWAL_PAID" : "CREATOR_WITHDRAWAL_REJECTED",
    actorId: principal.userId,
    entityId: withdrawalId,
    entityType: "CreatorWithdrawal",
    metadata: { amount: row.amount, note: input.note ?? "" },
  });

  await createInAppNotification({
    body:
      input.status === "PAID"
        ? `Rs ${row.amount} was sent to your ${row.payout.method === "BANK" ? "bank account" : row.payout.method === "ESEWA" ? "eSewa" : "Khalti"}.`
        : `Your request for Rs ${row.amount} was not paid.${input.note ? ` ${input.note}` : ""} You can ask again.`,
    category: "billing",
    data: { type: "CREATOR_WITHDRAWAL" },
    title: input.status === "PAID" ? "Payout sent" : "Payout not sent",
    userId: String(row.creatorUserId),
  }).catch(() => {});

  return { ...withdrawalJson(row) };
}
