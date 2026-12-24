import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { recordResidentHistory, staffChanges } from "@/modules/residents/resident-history";
import { assertPlanRoom } from "@/modules/billing/plan-limits";
import { Types } from "mongoose";
import type { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { logger } from "@/lib/logger";
import { phoneKey, phoneVariants } from "@/lib/phone-key";
import { escapeRegex } from "@/lib/validators";
import { paginationMeta, paginationRange } from "@/lib/pagination";
import { assertHostelAccess } from "@/lib/tenant";
import { Role } from "@/lib/roles";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { EmergencyContactModel } from "@hostel/db/models/EmergencyContact";
import { GuardianModel } from "@hostel/db/models/Guardian";
import { GuardianAccessModel } from "@hostel/db/models/GuardianAccess";
import { HostelModel } from "@hostel/db/models/Hostel";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { releaseGuardianAccounts } from "@/modules/guardian/guardian-account";
import { ResidentModel } from "@hostel/db/models/Resident";
import { ResidentDocumentModel } from "@hostel/db/models/ResidentDocument";
import { UserModel } from "@hostel/db/models/User";
import { UserResidentProfileModel } from "@hostel/db/models/UserResidentProfile";
import { SessionModel } from "@hostel/db/models/Session";
import { sendEmail } from "@hostel/shared/email/sender";
import { afterResponse } from "@/lib/after-response";
import { deadAddresses } from "@/modules/notifications/email-preference.service";
import {
  notifyResidentRoomChanged,
  notifyResidentStatusChanged,
} from "@/modules/residents/resident-changed-notify";
import { notifyResidentRegistered } from "@/modules/residents/resident-registered-notify";
import { admissionFormSubmitter, markAdmissionFormAdded } from "@/modules/residents/admission-form.service";
import { cardFromAdmissionForm } from "@/modules/residents/card-from-form";
import { openDetails, sealDetails } from "@/modules/residents/resident-details";
import {
  type AdmissionDocument,
  claimAdmissionDocuments,
  claimApplicantPhoto,
  listResidentDocuments,
  residentPhotoPath,
  saveResidentDocuments,
} from "@/modules/residents/applicant-photo";
import { streamCardPhoto } from "@/modules/users/resident-identity.service";
import {
  DEMO_RESIDENT_EMAIL,
  findLiveResidency,
  isDemoResidentEmail,
  liveResidencyMessage,
  releaseResidentAccount,
} from "@/modules/residents/live-residency";
import { wardRegisteredEmail } from "@hostel/shared/email/templates/guardian/ward-registered";
import { residentAccessClearedEmail } from "@hostel/shared/email/templates/resident/resident-access-cleared";
import { residentLinkedEmail } from "@hostel/shared/email/templates/resident/resident-linked";
import {
  assertActiveReferralCode,
  linkReferralOnRegistration,
} from "@/modules/referrals/referral.service";
import { normalizeResidentId } from "@/modules/users/resident-identity.service";
import {
  hasClearance,
  promoteAccountToResident,
  type ResidentPromotionClearance,
} from "@/modules/users/resident-promotion.service";
import { UserServiceError } from "@/modules/users/user.service";
import {
  getIntakeQuote,
  periodOfDate,
  raiseAdmissionInvoice,
} from "@/modules/residents/resident-intake.service";
import { ordinalDay, runBillingCycle, voidInvoice } from "@/modules/finance/billing.service";
import { billDayOf, getEffectiveSchedule, rateForRoomType } from "@/modules/finance/fee-schedule.service";
import { currentBsPeriod } from "@hostel/shared/calendar/bs";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { resolveRoom } from "@/modules/hostels/hostel-rooms.service";
import { hostelCalendarDay, hostelToday } from "@/lib/hostel-day";
import {
  defaultLastMonthCharge,
  settleLeavingMonth,
} from "@/modules/move-checklist/move-out-money";
import {
  checkInBooking,
  findHeldBooking,
  returnHeldBed,
  takeHeldBed,
} from "@/modules/bookings/booking-checkin.service";
import { stayEndsAt } from "@/modules/bookings/short-stay";
import { getHostelPayMethods } from "@/modules/finance/pay-instructions.service";
import {
  CapacityError,
  claimBedForRoomType,
  moveBedBetweenRoomTypes,
  releaseBedForRoomType,
} from "@/modules/hostels/hostel-capacity.service";
import type {
  emergencyContactCreateSchema,
  guardianCreateSchema,
  residentCreateSchema,
  residentListQuerySchema,
  residentStatusSchema,
  residentUpdateSchema,
} from "@/modules/residents/resident.validation";

type ResidentCreateInput = z.infer<typeof residentCreateSchema>;
type ResidentUpdateInput = z.infer<typeof residentUpdateSchema>;
type ResidentListQuery = z.infer<typeof residentListQuerySchema>;
type ResidentStatusInput = z.infer<typeof residentStatusSchema>;
type GuardianCreateInput = z.infer<typeof guardianCreateSchema>;
type EmergencyContactCreateInput = z.infer<typeof emergencyContactCreateSchema>;

type ResidentStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "MOVED_OUT";

export type ResidentRecord = {
  _id: Types.ObjectId;
  admissionFee?: number | null;
  admissionFeeDiscount?: number;
  createdAt?: Date;
  demoDataLabel?: string;
  depositAmount: number;
  /** Encrypted application form (`resident-details.ts`). */
  detailsData?: string | null;
  /** Their face from the admission form (`applicant-photo.ts`). */
  photoAssetId?: Types.ObjectId | null;
  email?: string;
  firstName: string;
  hostelId: Types.ObjectId;
  isDemoData?: boolean;
  lastName: string;
  feeOverrideReason?: string;
  floor?: number | null;
  lastMonthCharge?: "FULL_MONTH" | "TILL_DAY" | null;
  billingCycle?: "CALENDAR_MONTH" | "SAME_DAY" | null;
  leavingOn?: Date | null;
  dailyRate?: number | null;
  leavingReason?: string | null;
  monthlyFee?: number | null;
  moveInDate: Date;
  moveOutDate?: Date | null;
  phone: string;
  referralCode?: string;
  roomId?: Types.ObjectId | null;
  roomNumber?: string | null;
  residentType?: "STUDENT" | "WORKING_PROFESSIONAL" | "OTHER";
  roomType: string;
  status: ResidentStatus;
  updatedAt?: Date;
  userId?: Types.ObjectId;
};

type GuardianRecord = {
  _id: Types.ObjectId;
  createdAt?: Date;
  email?: string;
  firstName: string;
  hostelId: Types.ObjectId;
  isPrimary: boolean;
  lastName: string;
  phone: string;
  relation: string;
  residentId: Types.ObjectId;
  updatedAt?: Date;
};

type EmergencyContactRecord = {
  _id: Types.ObjectId;
  createdAt?: Date;
  hostelId: Types.ObjectId;
  isPrimary: boolean;
  name: string;
  phone: string;
  relation: string;
  residentId: Types.ObjectId;
  updatedAt?: Date;
};

export class ResidentServiceError extends Error {
  constructor(
    message: string,
    public errorCode = "RESIDENT_ERROR",
    public status = 400,
  ) {
    super(message);
  }
}

function normalizeObjectId(value: string, label = "id") {
  if (!Types.ObjectId.isValid(value)) {
    throw new ResidentServiceError(`Invalid ${label}.`, "INVALID_OBJECT_ID", 422);
  }

  return new Types.ObjectId(value);
}

function normalizeObjectIds(values: string[]) {
  return values.map((value) => normalizeObjectId(value));
}

function definedUpdate(input: Record<string, unknown>, omittedKeys: string[] = []) {
  return Object.fromEntries(
    Object.entries(input).filter(
      ([key, value]) => value !== undefined && !omittedKeys.includes(key),
    ),
  );
}

function resolveAdminHostelId(principal: ApiPrincipal, requestedHostelId?: string) {
  if (requestedHostelId) {
    assertHostelAccess(principal, requestedHostelId);
    return normalizeObjectId(requestedHostelId, "hostel id");
  }

  if (principal.hostelIds.length === 1) {
    return normalizeObjectId(principal.hostelIds[0], "hostel id");
  }

  throw new ResidentServiceError(
    "A hostelId is required for this hostel admin action.",
    "HOSTEL_SCOPE_REQUIRED",
    422,
  );
}

function scopedHostelFilter(principal: ApiPrincipal, requestedHostelId?: string) {
  if (requestedHostelId) {
    return { hostelId: resolveAdminHostelId(principal, requestedHostelId) };
  }

  return {
    hostelId: {
      $in: normalizeObjectIds(principal.hostelIds),
    },
  };
}

/** The login behind a resident row, when they have activated one. */
type ResidentAccount = { email: string; image: string | null; name: string; signedIn: boolean };

/**
 * What each resident is billed a month: their special fee, else this month's
 * rate card for their room type (the lookup billing uses), else null — the card
 * prices nothing for that room type. One rate-card read per hostel.
 */
async function rentReader(residents: ResidentRecord[]) {
  const period = currentBsPeriod();
  const hostels = [
    ...new Set(
      residents
        .filter((resident) => resident.monthlyFee === null || resident.monthlyFee === undefined)
        .map((resident) => resident.hostelId.toString()),
    ),
  ];
  const schedules = new Map(
    await Promise.all(hostels.map(async (id) => [id, await getEffectiveSchedule(id, period)] as const)),
  );

  return (resident: ResidentRecord): number | null =>
    typeof resident.dailyRate === "number"
      ? null // A per-day stay has no month's rent.
      : resident.monthlyFee ?? rateForRoomType(schedules.get(resident.hostelId.toString()), resident.roomType)?.monthlyAmount ?? null;
}

async function serializeOne(resident: ResidentRecord) {
  return serializeResident(resident, (await rentReader([resident]))(resident));
}

function serializeResident(resident: ResidentRecord, monthlyRent: number | null) {
  return {
    /** What was levied at intake. Null — not zero — when none was. */
    admissionFee: resident.admissionFee ?? null,
    admissionFeeDiscount: resident.admissionFeeDiscount ?? 0,
    billingCycle: resident.billingCycle ?? "CALENDAR_MONTH",
    /** "Bills on the 20th" (field review E2) — same-day residents' own day, the 1st otherwise. */
    billsOn: `Bills on the ${ordinalDay(billDayOf(resident) ?? 1)}`,
    /** Their move-out notice (E5): the day they said they are leaving. */
    leavingOn: resident.leavingOn?.toISOString() ?? null,
    leavingReason: resident.leavingReason ?? null,
    createdAt: resident.createdAt?.toISOString(),
    demoDataLabel: resident.demoDataLabel ?? "",
    depositAmount: resident.depositAmount,
    email: resident.email ?? "",
    firstName: resident.firstName,
    hostelId: resident.hostelId.toString(),
    id: resident._id.toString(),
    isDemoData: Boolean(resident.isDemoData),
    lastName: resident.lastName,
    monthlyFee: resident.monthlyFee ?? 0,
    /** The rent they are billed a month — special fee or rate card; null when neither prices it. */
    monthlyRent,
    /** A per-day stay's rupees a night (their check-out is `leavingOn`); null for a monthly resident. */
    dailyRate: resident.dailyRate ?? null,
    /** A special fee replaces the room type's rate, with the reason it was given. */
    specialFee:
      resident.monthlyFee === null || resident.monthlyFee === undefined
        ? null
        : { amount: resident.monthlyFee, reason: resident.feeOverrideReason ?? "" },
    floor: resident.floor ?? null,
    roomId: resident.roomId?.toString() ?? null,
    roomNumber: resident.roomNumber ?? null,
    moveOutDate: resident.moveOutDate?.toISOString() ?? null,
    moveInDate: resident.moveInDate.toISOString(),
    phone: resident.phone,
    /** Their admission-form photo, through the staff route. The account's own picture wins where there is one. */
    photo: resident.photoAssetId ? residentPhotoPath(resident._id, resident.photoAssetId) : null,
    referralCode: resident.referralCode ?? "",
    residentType: resident.residentType ?? "STUDENT",
    roomType: resident.roomType,
    status: resident.status,
    updatedAt: resident.updatedAt?.toISOString(),
    userId: resident.userId?.toString(),
  };
}

function serializeGuardian(guardian: GuardianRecord) {
  return {
    createdAt: guardian.createdAt?.toISOString(),
    email: guardian.email ?? "",
    firstName: guardian.firstName,
    hostelId: guardian.hostelId.toString(),
    id: guardian._id.toString(),
    isPrimary: guardian.isPrimary,
    lastName: guardian.lastName,
    phone: guardian.phone,
    relation: guardian.relation,
    residentId: guardian.residentId.toString(),
    updatedAt: guardian.updatedAt?.toISOString(),
  };
}

function serializeEmergencyContact(contact: EmergencyContactRecord) {
  return {
    createdAt: contact.createdAt?.toISOString(),
    hostelId: contact.hostelId.toString(),
    id: contact._id.toString(),
    isPrimary: contact.isPrimary,
    name: contact.name,
    phone: contact.phone,
    relation: contact.relation,
    residentId: contact.residentId.toString(),
    updatedAt: contact.updatedAt?.toISOString(),
  };
}

export async function auditResidentAction(
  principal: ApiPrincipal,
  hostelId: Types.ObjectId,
  residentId: Types.ObjectId,
  action: string,
  metadata: Record<string, unknown> = {},
) {
  await AuditLogModel.create({
    action,
    actorId: principal.userId,
    entityId: residentId.toString(),
    entityType: "Resident",
    hostelId,
    metadata,
  });
}

export async function findResidentForPrincipal(
  residentId: string,
  principal: ApiPrincipal,
  requestedHostelId?: string,
) {
  const resident = await ResidentModel.findOne({
    _id: normalizeObjectId(residentId, "resident id"),
    isDeleted: false,
    ...scopedHostelFilter(principal, requestedHostelId),
  }).lean<ResidentRecord | null>();

  if (!resident) {
    throw new ResidentServiceError("Resident was not found.", "RESIDENT_NOT_FOUND", 404);
  }

  return resident;
}

function residentDashboardUrl() {
  const base =
    process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return `${base}/resident/dashboard`;
}

/**
 * Which account this intake is actually about, and how we know.
 *
 * Two handles, in order of how much they prove. A scanned platform resident ID
 * is the person themselves — the hostel held their card up to a camera and the
 * server resolved it to one row. An email address is a guess that is usually
 * right: `Resident.email` comes off `primaryEmail`, which the resident typed
 * into their profile and may edit independently of the address they sign in
 * with, so it identifies the account only as long as nobody has changed either.
 *
 * The returned `email` is always the **account's own** address, never the one
 * on the intake form: that is the mailbox the welcome mail has to reach, and the
 * two drift apart exactly when it matters.
 */
type IntakeAccount =
  | { email: string; reason?: undefined; userId: Types.ObjectId }
  | { email?: undefined; reason: string; userId?: undefined };

export async function findAccountForIntake(
  /*
   * The address on the intake, not a saved resident. `createResident` resolves
   * the account *before* anything is written — it is how the intake finds out
   * the person already lives in another hostel — and hands the answer to
   * `linkResidentAccount` rather than paying for the lookup twice.
   */
  intakeEmail: string | undefined,
  scannedResidentId?: string,
  /** Signed in when they sent the hostel's admission form (`admissionFormSubmitter`). */
  formSubmitter?: Types.ObjectId | null,
): Promise<IntakeAccount> {
  const scanned = scannedResidentId ? normalizeResidentId(scannedResidentId) : null;

  if (scanned) {
    const user = await UserModel.findOne({
      isDeleted: { $ne: true },
      userResidentId: scanned,
    })
      .select("_id email")
      .lean<{ _id: Types.ObjectId; email?: string } | null>();

    if (user?.email) {
      return { email: user.email.trim().toLowerCase(), userId: user._id };
    }

    /*
     * The card resolved to a real account that has no address on it. We stop
     * here rather than falling through to the email on the form: that email
     * would find a *different* account, and linking the wrong person to a bed is
     * a worse outcome than an activation code.
     */
    if (user) {
      return { reason: "ACCOUNT_HAS_NO_EMAIL" };
    }

    // A card that matches nobody — a deleted account, a stale printout — is not
    // fatal. The email below is still worth trying.
  }

  // The account that sent the form is them, whatever address they typed on it.
  if (formSubmitter) {
    const user = await UserModel.findOne({ _id: formSubmitter, isDeleted: { $ne: true } })
      .select("_id email")
      .lean<{ _id: Types.ObjectId; email?: string } | null>();

    if (user?.email) {
      return { email: user.email.trim().toLowerCase(), userId: user._id };
    }
  }

  const email = intakeEmail?.trim().toLowerCase();

  if (!email) {
    return { reason: "NO_EMAIL" };
  }

  /*
   * Only ever promotes an account the resident already owns. If they have none,
   * creating one would mean mailing them a temporary password — and residents
   * are never sent credentials — so QR activation takes over instead.
   *
   * **All of them, and the promotable one wins.** An address is not unique in
   * the users collection and in practice is not unique in the field either: an
   * `INVITED` warden row the person never signed in to, sitting beside the
   * `PUBLIC` account they actually use, is the ordinary case. `findOne` returned
   * whichever Mongo reached first, and when that was the staff row the intake
   * refused the upgrade and the real account stayed public. A PUBLIC account is
   * the one this is allowed to raise; a RESIDENT one is already right.
   */
  const accounts = await UserModel.find({
    email,
    isDeleted: { $ne: true },
  })
    .select("_id email role")
    .lean<{ _id: Types.ObjectId; email?: string; role?: string }[]>();

  /*
   * Preference, not exclusion. A RESIDENT row is already right and a PUBLIC one
   * is the account the person actually uses day to day, so either wins over a
   * staff row on the same address. But when the staff row is the *only* one,
   * that is still them — and residency has no blocker, so it is promoted and
   * whatever it held is cleared (`promoteAccountToResident`). Refusing there is
   * what left a registered resident on a public login.
   */
  const promotable =
    accounts.find((account) => account.role === Role.RESIDENT) ??
    accounts.find((account) => account.role === Role.PUBLIC) ??
    accounts[0];

  if (!promotable) {
    return { reason: "NO_ACCOUNT" };
  }

  return {
    email: promotable.email?.trim().toLowerCase() ?? email,
    userId: promotable._id,
  };
}

/**
 * A login for somebody registered off the admission form whose email had none.
 *
 * No password is made, so none is sent — residents are never handed
 * credentials. They sign in with Google on that address, or set a password
 * through "Forgot password", and land on the resident portal; either one proves
 * the mailbox is theirs. ACTIVE rather than INVITED: an invited row being
 * promoted reads as an invitation they never opened, and mails them about it.
 */
export async function openResidentLogin(email: string, name: string): Promise<IntakeAccount> {
  // Never a second account on an address: one that has any is answered as is.
  const existing = await findAccountForIntake(email);

  if (existing.reason !== "NO_ACCOUNT") return existing;

  try {
    const user = await UserModel.create({
      email,
      name: name.trim() || email,
      role: Role.PUBLIC,
      status: "ACTIVE",
    });

    return { email, userId: user._id };
  } catch {
    // Their own sign-up landed first: that account is them.
    return findAccountForIntake(email);
  }
}

export type ResidentAccountLink = {
  /** Why the account was not linked, when it was not. */
  reason?: string;
  /**
   * What becoming a resident took away, when it took anything.
   *
   * Returned rather than only emailed so the intake screen can say it out loud
   * too — an admin who has just closed somebody's warden access from a resident
   * form is entitled to know that is what the button did.
   */
  cleared?: ResidentPromotionClearance;
  emailed: boolean;
  linked: boolean;
  /**
   * The account this resident now signs in with, when one was linked.
   *
   * Returned rather than re-derived because the caller's next act is to notify
   * them, and re-finding the account from the resident's email is the exact
   * mistake `findAccountForIntake` documents: `Resident.email` is a field the
   * resident types into their profile, and it is not necessarily the address on
   * the account they sign in with.
   */
  userId?: string;
};

/**
 * Turns the resident's email into a working login the moment they are
 * registered — the same account upgrade a hostel owner gets when the platform
 * approves their hostel (ARCHITECTURE.md §3.2). A PUBLIC account keeps its
 * password and is simply promoted to RESIDENT, so the resident signs in the way
 * they always did and lands on /resident/dashboard.
 *
 * Which account that is comes from {@link findAccountForIntake}: the card the
 * hostel scanned when there was one, the email on the intake otherwise.
 *
 * QR activation stays as the manual fallback: residents registered without an
 * email and no card, or whose email already belongs to a staff account, still
 * redeem a code. Nothing here may fail the registration itself — the resident
 * record and their bed are already committed by the time this runs.
 */
export async function linkResidentAccount(
  resident: ResidentRecord,
  hostelId: Types.ObjectId,
  principal: ApiPrincipal,
  scannedResidentId?: string,
  /*
   * Whether to send the "you can sign in now" mail from here.
   *
   * A registration sends its own, richer confirmation instead
   * (`residentRegisteredEmail`), which covers the room, the rent and the first
   * invoice as well as the login — and which goes to residents who could not be
   * linked at all, who this mail by definition never reached. Two emails about
   * the same event, one of them a strict subset of the other, is worse than
   * either. The status-change path keeps it: marking somebody ACTIVE months
   * later is not a registration and has no confirmation of its own.
   */
  sendWelcome = true,
  /*
   * The account `createResident` already resolved before writing anything. It
   * has to know who the person is up front — that is how it refuses somebody
   * who lives in another hostel — so it passes the answer on rather than having
   * this look the same person up a second time.
   */
  resolvedAccount?: IntakeAccount,
): Promise<ResidentAccountLink> {
  /*
   * The scanned card wins, and it is tried first.
   *
   * A hostel that scanned somebody has *already* had the server resolve them to
   * an exact account — that is what `lookupResidentProfile` did to produce the
   * prefill on the screen. Re-deriving the same person from an email string
   * afterwards was the whole defect: the address on the intake is
   * `primaryEmail`, a field the resident types into their profile and can
   * change, while sign-in uses `User.email`. When the two differed the lookup
   * found nothing, the intake reported `NO_ACCOUNT`, and a resident the hostel
   * had physically scanned was left with a public account and no portal.
   *
   * Email stays as the fallback, because the manual path has no card to read.
   */
  const account =
    resolvedAccount ?? (await findAccountForIntake(resident.email, scannedResidentId));

  if (!account.userId) {
    return { emailed: false, linked: false, reason: account.reason };
  }

  const email = account.email;
  const userId = account.userId;

  try {
    const hostel = await HostelModel.findById(hostelId)
      .select("name")
      .lean<{ name?: string } | null>();

    /*
     * Same guard the QR flow enforces: one live resident profile per account,
     * so a returning resident cannot end up occupying two beds at once.
     *
     * **Asked before anything is written.** It used to run after the promotion
     * below, so a refusal returned `ACCOUNT_ALREADY_LINKED` over an account that
     * had already been handed this hostel. On 2026-09-11 a second hostel scanned
     * somebody who lived elsewhere; the link was refused and their login kept
     * both hostels for good — two `hostelIds` on every token, and everything that
     * resolves "the" hostel as the only one on the token treated them as
     * belonging to none. `createResident` now refuses that intake earlier, but
     * `updateResidentStatus` links through here with no such check, and two
     * hostels racing on one person get past it.
     */
    const conflicting = await ResidentModel.findOne({
      _id: { $ne: resident._id },
      isDeleted: false,
      status: { $in: ["ACTIVE", "PENDING"] },
      userId,
    }).lean<ResidentRecord | null>();

    if (conflicting) {
      return { emailed: false, linked: false, reason: "ACCOUNT_ALREADY_LINKED" };
    }

    /*
     * The row first, then the account.
     *
     * So a hostel only ever lands on a login whose resident row already points
     * back at it — which is what lets `deleteResident`'s `$pull`, keyed off
     * `resident.userId`, always take it off again.
     *
     * The account, and **only** the account.
     *
     * This used to `$set: { status: "ACTIVE" }` as well, and that write ran
     * after `raiseFirstMonthInvoice` had already decided not to bill. So a
     * warden who registered a pre-booking — the mobile intake's "not yet
     * arrived" toggle, which sends `PENDING` — got a resident who was silently
     * flipped to ACTIVE by the account link with **no rent invoice at all**:
     * the intake skipped them for being `PENDING` (`findBillableResidents`
     * bills the admitted only) and `updateResidentStatus` could never bill them
     * afterwards, because its `resident.status !== "ACTIVE"` guard was already
     * false. A resident living in the building, on the roll, owing nothing for
     * their move-in month, for ever.
     *
     * Linking a login is not admitting somebody. Both callers already own the
     * status: `createResident` writes what the form asked for, and
     * `updateResidentStatus` has just written ACTIVE itself — and *that* path
     * bills the move-in month on the way through, which is the whole point of
     * keeping the two acts separate.
     */
    await ResidentModel.updateOne(
      { _id: resident._id, isDeleted: false },
      {
        $set: {
          updatedBy: principal.userId,
          userId,
        },
      },
    );

    /*
     * The account, not the address, and residency wins.
     *
     * `registerOrUpgradeUserByEmail` used to do this, and it did two things
     * wrong for an intake. It re-derived the account from the email string —
     * throwing away the exact row `findAccountForIntake` had already resolved,
     * and matching a second row on the same mailbox instead — and it refused to
     * change the role of anything that was not already PUBLIC. Between them,
     * somebody with an unaccepted warden invitation on their address was
     * registered, invoiced and welcomed, and then left signed in as a public
     * user with no portal. `promoteAccountToResident` takes the id and clears
     * whatever stood in the way, reporting what it cleared so the resident can
     * be told.
     *
     * A refusal — an administrator account on the address — unlinks the row
     * again rather than leaving it pointing at a login that is not a resident.
     * That is the whole rollback: the promotion refuses before it writes, and
     * once its one write has landed it does not throw.
     */
    const upgrade = await promoteAccountToResident({
      hostelId,
      name: `${resident.firstName} ${resident.lastName}`.trim(),
      performedBy: principal.userId,
      phone: resident.phone,
      userId,
    }).catch(async (error: unknown) => {
      await ResidentModel.updateOne(
        { _id: resident._id, userId },
        { $set: { updatedBy: principal.userId }, $unset: { userId: "" } },
      );

      throw error;
    });

    await auditResidentAction(
      principal,
      hostelId,
      resident._id,
      "RESIDENT_ACCOUNT_LINKED",
      {
        clearedMemberships: upgrade.cleared.clearedMemberships.length,
        clearedRole: upgrade.cleared.clearedRole,
        email,
        upgraded: upgrade.upgraded,
      },
    );

    // Never blocks the link: a bounced welcome mail must not leave the resident
    // unable to reach a portal they can already sign in to.
    let emailed = false;

    if (sendWelcome) {
      try {
        await sendEmail({
          hostelId: String(resident.hostelId),
          to: email,
          ...residentLinkedEmail({
            dashboardUrl: residentDashboardUrl(),
            hostelName: hostel?.name ?? "your hostel",
            residentName: resident.firstName,
          }),
        });
        emailed = true;
      } catch {
        emailed = false;
      }
    }

    /*
     * And, separately, what becoming a resident took away.
     *
     * Sent whether or not the welcome mail was — a registration sends its own
     * richer confirmation instead of the welcome, and somebody whose warden
     * access has just been closed still has to be told. Not sent when nothing
     * was cleared, which is the ordinary case: a second mail listing an empty
     * set is noise.
     *
     * Never blocks the link, for the same reason the welcome does not.
     */
    if (hasClearance(upgrade.cleared)) {
      try {
        await sendEmail({
          hostelId: String(resident.hostelId),
          to: email,
          ...residentAccessClearedEmail({
            clearedMemberships: upgrade.cleared.clearedMemberships,
            clearedRole: upgrade.cleared.clearedRole,
            hostelName: hostel?.name ?? "your hostel",
            reactivatedInvite: upgrade.cleared.activatedInvite,
            residentName: resident.firstName,
          }),
        });
      } catch {
        // The access is already cleared; a bounced notice must not undo it.
      }
    }

    return {
      cleared: upgrade.cleared,
      emailed,
      linked: true,
      userId: userId.toString(),
    };
  } catch (error) {
    // An administrator account on the same address, a database that would not
    // take the write — the resident is registered either way and can still be
    // activated by QR code.
    return {
      emailed: false,
      linked: false,
      reason: error instanceof UserServiceError ? error.errorCode : "ACCOUNT_LINK_FAILED",
    };
  }
}

/** True for a MongoServerError raised by a unique-index violation. */
function isDuplicateKeyError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

/**
 * Which field a duplicate-key error was actually about.
 *
 * There are two unique indexes on a resident now, so mapping every E11000 to
 * "phone taken" would tell an admin to change a number that was never the
 * problem. Mongo names the offending index in `keyPattern`; when the driver
 * gives us neither that nor `keyValue` we fall back to the phone, which is the
 * older and far more common collision.
 */
function duplicateKeyField(error: unknown): "email" | "phone" {
  const key = (error as { keyPattern?: Record<string, unknown> })?.keyPattern;

  return key && "email" in key ? "email" : "phone";
}

/**
 * The email as it is stored — `Resident.email` carries `lowercase: true`, so a
 * query built from raw form input would miss `Asha@Gmail.com` against the
 * `asha@gmail.com` already on the roll. Empty string and whitespace collapse to
 * `undefined`: "no email" is not a value two residents can collide on.
 */
function normalizedEmail(email: string | undefined): string | undefined {
  return email?.trim().toLowerCase() || undefined;
}

/**
 * The move-in month's rent, raised as the resident is admitted.
 *
 * ## Why this exists at all
 *
 * Nothing used to bill a new resident until the monthly cron ran on the 1st, and
 * the cron bills the month it wakes up in. So somebody admitted on 20 August was
 * first invoiced for **September** and the twelve days of August they actually
 * lived there were never charged to anybody — silently, on every intake, in a
 * product whose whole subject is rent.
 *
 * ## It is `runBillingCycle`, not a second billing path
 *
 * `billing.service` documents at length why there is exactly one way an
 * obligation comes into existence, and that three paths disagreeing about
 * proration is what it replaced. A shortcut here — "create an invoice for the
 * quoted first month" — would be the fourth. Restricting the run to one resident
 * and one period gets the same proration, the same reference code, the same
 * credit application and the same audit entry, and it is idempotent: the unique
 * `(hostelId, residentId, period, kind)` index makes a second call a no-op, so
 * the activation path below can call it again without double-billing.
 *
 * ## Nothing here may fail the registration
 *
 * Same rule as the admission invoice, and for the same reason: the resident
 * exists and their bed is spent by the time this runs. A hostel with no rate
 * card gets `billed: []` and a reason on the response — which is a real and
 * expected outcome, not an error (`finance` §7.3) — rather than an intake that
 * reports failure after succeeding.
 */
async function raiseFirstMonthInvoice(input: {
  hostelId: Types.ObjectId | string;
  moveInDate: Date;
  principal: ApiPrincipal;
  residentId: Types.ObjectId;
}): Promise<FirstMonthInvoiceResult> {
  const period = periodOfDate(input.moveInDate);

  try {
    const result = await runBillingCycle(
      {
        hostelId: input.hostelId,
        period,
        residentIds: [input.residentId],
      },
      input.principal,
    );

    const invoice = result.billed[0];

    if (invoice) {
      return {
        amount: invoice.amount,
        dueDate: invoice.dueDate,
        invoiceId: invoice.invoiceId,
        period,
        raised: true,
        referenceCode: invoice.referenceCode,
      };
    }

    /*
     * Not billed, and the run says why. The three that actually happen are a
     * `PENDING` resident (`findBillableResidents` bills only the admitted —
     * they are billed when somebody marks them active), an already-billed
     * month, and a hostel with no rate card.
     */
    return {
      period,
      raised: false,
      reason:
        result.skipped[0]?.reason ?? result.failures[0]?.errorCode ?? "NOT_BILLABLE_YET",
    };
  } catch (error) {
    return {
      period,
      raised: false,
      reason: error instanceof Error ? error.message : "FIRST_MONTH_INVOICE_FAILED",
    };
  }
}

export type FirstMonthInvoiceResult =
  | { period: string; raised: false; reason: string }
  | {
      amount: number;
      dueDate: Date;
      invoiceId: string;
      period: string;
      raised: true;
      referenceCode: string;
    };

/*
 * A resident registered for a later day is `PENDING` ("To check in") until that
 * day: their joining bill is owed and collectable now, but they are not counted as
 * living here and no rent is billed. They used to go on the roll as `ACTIVE` the
 * moment the form was saved (2026-12-13). Go twin: `hostelresidents/arrivals.go`.
 */

/** Whether a check-in date is after today in Nepal. */
const arrivesLater = (moveIn: Date | null | undefined) => Boolean(moveIn && moveIn > hostelToday());

/**
 * Takes back what was billed for a check-in day that is no longer it: the unpaid
 * rent goes (checking in bills the right days) and the joining bill is due on the
 * new day. Money already settled stays as it is.
 */
async function rebookBills(resident: ResidentRecord, to: Date, principal: ApiPrincipal) {
  const open = { hostelId: resident.hostelId, residentId: resident._id, status: "OPEN" };

  await nonFatal(async () => {
    const rent = await InvoiceModel.find({ ...open, kind: "MONTHLY_RENT" })
      .select("_id")
      .lean<{ _id: Types.ObjectId }[]>();

    for (const invoice of rent) {
      await nonFatal(() => voidInvoice(invoice._id, { principal, reason: "Check-in date changed" }));
    }

    await InvoiceModel.updateMany({ ...open, kind: "ADMISSION_FEE" }, { $set: { dueDate: to } });
  });
}

/**
 * The first step of the billing-cycle cron: everyone whose check-in day has come is
 * checked in, which bills their first month. Only rows untouched since before that
 * day: staff who set somebody back to "To check in" on the day itself are not
 * overruled the next night.
 */
export async function checkInArrivals(): Promise<number> {
  await connectToDatabase();

  const rows = await ResidentModel.find({
    $expr: { $lt: ["$updatedAt", "$moveInDate"] },
    isDeleted: false,
    moveInDate: { $lte: hostelToday() },
    status: "PENDING",
  })
    .select("hostelId updatedBy")
    .lean<{ _id: Types.ObjectId; hostelId: Types.ObjectId; updatedBy: Types.ObjectId }[]>();
  let checkedIn = 0;

  for (const row of rows) {
    const hostelId = row.hostelId.toString();

    // On behalf of whoever set the date.
    const done = await nonFatal(() =>
      updateResidentStatus(
        row._id.toString(),
        { hostelId, status: "ACTIVE" },
        { hostelIds: [hostelId], role: "HOSTEL_ADMIN", userId: row.updatedBy.toString() } as ApiPrincipal,
      ),
    );

    checkedIn += done ? 1 : 0;
  }

  return checkedIn;
}

/**
 * Runs work that must not be able to fail the write it follows.
 *
 * Returns `null` instead of throwing. Every caller here is past the point where
 * the resident record is committed, so the only question left is what the screen
 * is told — and "registration failed" over a resident who is registered is the
 * worst available answer.
 */
async function nonFatal<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    logger.error("Post-registration step failed; the resident is registered.", {
      error: error instanceof Error ? error.message : String(error),
    });

    return null;
  }
}

/**
 * Takes the demo resident off every roll it is on — this hostel's included —
 * so the intake that follows registers it fresh. Soft-deleted like
 * `deleteResident`: its bed goes back and the account loses that hostel. The
 * account keeps its RESIDENT role; the new row is about to take it.
 */
export async function removeDemoResident(principal: ApiPrincipal) {
  const rows = await ResidentModel.find({ email: DEMO_RESIDENT_EMAIL, isDeleted: { $ne: true } })
    .select("_id hostelId roomType status userId")
    .lean<Pick<ResidentRecord, "_id" | "hostelId" | "roomType" | "status" | "userId">[]>();

  for (const row of rows) {
    await ResidentModel.updateOne(
      { _id: row._id },
      {
        $set: {
          deletedAt: new Date(),
          deletedBy: principal.userId,
          isDeleted: true,
          updatedBy: principal.userId,
        },
      },
    );

    if (row.status !== "MOVED_OUT") {
      await releaseBedForRoomType(row.hostelId, row.roomType);
    }

    if (row.userId) {
      await UserModel.updateOne({ _id: row.userId }, { $pull: { hostelIds: row.hostelId } });
    }
  }
}

export async function createResident(
  input: ResidentCreateInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const hostelId = resolveAdminHostelId(principal, input.hostelId);

  const email = normalizedEmail(input.email);

  if (isDemoResidentEmail(email)) {
    await removeDemoResident(principal);
  }

  /*
   * Checked before the bed is claimed so a duplicate never spends and refunds a
   * unit of vacancy. Soft-deleted residents are excluded on purpose: removing
   * someone has to free their phone number for a later re-registration.
   *
   * **Email is checked here too, and it was not before.** An admin who hit the
   * phone conflict, changed the number and submitted again registered the same
   * person twice — same mailbox, two resident records, and `linkResidentAccount`
   * then refusing the second one with `ACCOUNT_ALREADY_LINKED` because one
   * account cannot hold two live resident profiles. The number was the only
   * thing the hostel was ever asked to keep unique; the mailbox is what actually
   * identifies the person to the product, because it is what they sign in with.
   *
   * One query, not two: this runs on the slowest path in the portal and a second
   * round trip for the second field would be paid on every intake.
   */
  const samePhone = { $in: phoneVariants(input.phone) };
  const existing = await ResidentModel.findOne({
    hostelId,
    /*
     * `$ne: true`, not `false`. A resident registered before `isDeleted` existed
     * has no such field, and `isDeleted: false` does not match a missing key —
     * so the oldest residents on a roll, the ones most likely to have collected
     * a duplicate already, were invisible to this check. The rest of the
     * codebase (`getInvoiceMatrix`, `findBillableResidents`) already tests it
     * this way; this was the one that did not.
     *
     * Deliberately wider than the unique index's own filter, which cannot use
     * `$ne`. Being stricter here than the index costs a refused intake that the
     * database would have allowed, and that refusal is the correct answer.
     */
    isDeleted: { $ne: true },
    // A moved-out row is history, not a holder of the number: the same person
    // coming back is a new stay on a new row.
    status: { $ne: "MOVED_OUT" },
    ...(email ? { $or: [{ phone: samePhone }, { email }] } : { phone: samePhone }),
  }).lean<ResidentRecord>();

  if (existing) {
    const onPhone = phoneKey(existing.phone) === phoneKey(input.phone);

    throw new ResidentServiceError(
      onPhone
        ? `${existing.firstName} ${existing.lastName} is already registered here with the phone ${input.phone}.`
        : `${existing.firstName} ${existing.lastName} is already registered here with the email ${email}. Use a different address, or edit the resident that already exists.`,
      onPhone ? "RESIDENT_PHONE_TAKEN" : "RESIDENT_EMAIL_TAKEN",
      409,
    );
  }

  /*
   * One person, one home — held here, before anything is written.
   *
   * The rule used to live only in `linkResidentAccount`, which runs after the
   * row, the bed and the invoices are committed and answers a conflict with
   * `linked: false`. So a resident of one hostel could be scanned and admitted
   * at a second: two rows, two beds, two bills, one login that silently did not
   * link. Asked on the account the card resolves to and on every address we
   * hold for them, in any hostel — the same-hostel check above only ever saw
   * this hostel's phone and email.
   */
  const account = await findAccountForIntake(
    email,
    input.userResidentId,
    input.admissionFormId ? await admissionFormSubmitter(hostelId, input.admissionFormId) : null,
  );
  const residency = await findLiveResidency(
    { emails: [email, account.email], userIds: [account.userId] },
    hostelId,
  );

  if (residency) {
    throw new ResidentServiceError(
      liveResidencyMessage(`${input.firstName} ${input.lastName}`, residency),
      residency.sameHostel ? "RESIDENT_ALREADY_HERE" : "RESIDENT_LIVES_ELSEWHERE",
      409,
    );
  }

  // A mistyped referral code fails here, before any bed is spent — the admin
  // clears the field and retries rather than losing the whole intake.
  if (input.referralCode) {
    await assertActiveReferralCode(input.referralCode, hostelId);
  }

  /*
   * The price is resolved here, not received. The screen showed the same figures
   * before the warden pressed the button, but quoting again at the moment of
   * writing is what makes them true: a rate card can be replaced between opening
   * the form and submitting it, and the number that goes on the invoice has to
   * be the one in force now rather than the one on somebody's screen.
   */
  const quote = await getIntakeQuote(hostelId, {
    admissionFee: input.admissionFee,
    billingCycle: input.billingCycle,
    depositAmount: input.depositAmount,
    formFee: input.formFee,
    monthlyFee: input.monthlyFee,
    moveInDate: input.moveInDate,
    referralCode: input.referralCode,
    roomType: input.roomType,
    checkOutDate: input.checkOutDate,
    dailyRate: input.dailyRate,
    stayType: input.stayType,
  });

  /*
   * A per-day stay at the desk (docs/PLANS_BRANCHES_SHORT_STAYS.md Phase F): the
   * night's rate is frozen on the resident and their check-out is the leaving
   * day, so Home's "Leaving today" and Check out handle them like anyone else.
   * Refused before a bed is spent when nothing prices a night.
   */
  const perDay = input.stayType === "DAILY" ? quote.stay : null;

  if (perDay && perDay.dailyRate === null) {
    throw new ResidentServiceError(
      `${roomTypeLabel(input.roomType)} has no per-day rate. Set one under Room types, or type the rate for this stay.`,
      "STAY_RATE_MISSING",
      422,
    );
  }

  const checkOutDay = perDay && input.checkOutDate ? hostelCalendarDay(input.checkOutDate) : null;

  /*
   * A card whose account holds a confirmed booking here already has a bed: it
   * becomes theirs (moved across if the room type changed) instead of a second
   * one being claimed. Personal — only the scanned card's own account counts.
   */
  const heldBooking =
    input.userResidentId && account.userId ? await findHeldBooking(hostelId, account.userId) : null;

  await assertPlanRoom(hostelId, "residents");

  // The numbered room, checked before any bed is spent: this hostel's, the
  // room type asked for, and a bed free in it.
  const room = await resolveRoom(hostelId, input.roomId);

  // The desk's photo, checked before a bed is spent: a bad one refuses the intake, not half of it.
  const photoAssetId = input.photo ? await claimApplicantPhoto(input.photo, hostelId) : null;
  const scans = input.documents ? await claimAdmissionDocuments(input.documents, hostelId) : [];

  if (room && room.roomType !== input.roomType) {
    throw new ResidentServiceError(
      `Room ${room.number} is ${roomTypeLabel(room.roomType)}, not ${roomTypeLabel(input.roomType)}.`,
      "ROOM_TYPE_MISMATCH",
      409,
    );
  }

  // Claim the bed before creating the resident: if the room type is full this
  // throws and no half-registered resident is left behind.
  // A short stay's guest: nights paid through the booking, no joining or monthly invoice.
  const shortStay = heldBooking?.stay ?? null;

  if (heldBooking) {
    await takeHeldBed(heldBooking, input.roomType);
  } else {
    await claimBedForRoomType(hostelId, input.roomType);
  }

  let resident;

  try {
    resident = await ResidentModel.create({
      // `userResidentId` is how the intake identifies the *account*; it is not
      // a field of the resident record and must not be written onto one.
      ...definedUpdate(input, [
        "admissionFee",
        "depositAmount",
        "feeReason",
        "formFee",
        "monthlyFee",
        "referralCode",
        "roomId",
        "userResidentId",
        "details",
        "admissionFormId",
        "photo",
        "documents",
        "stayType",
        "checkOutDate",
        "dailyRate",
      ]),
      ...(photoAssetId ? { photoAssetId } : {}),
      detailsData: sealDetails(input.details),
      ...(input.admissionFormId ? { admissionFormId: new Types.ObjectId(input.admissionFormId) } : {}),
      ...(input.monthlyFee !== undefined && !perDay
        ? {
            feeOverrideReason: input.feeReason,
            feeOverrideSetAt: new Date(),
            feeOverrideSetBy: principal.userId,
            monthlyFee: input.monthlyFee,
          }
        : {}),
      ...(room ? { floor: room.floor, roomId: room._id, roomNumber: room.number } : {}),
      // Typed at the desk with the person there: their first sign-in links straight here.
      deskIntake: !input.userResidentId && Boolean(email),
      admissionFee: quote.admissionFee > 0 ? quote.admissionFee : null,
      admissionFeeDiscount: quote.referral.discount,
      createdBy: principal.userId,
      // Their own deposit when the desk set one, the rate card's otherwise —
      // the same figure the joining invoice charges.
      depositAmount: quote.depositAmount,
      hostelId,
      isDeleted: false,
      referralCode: quote.referral.code ?? undefined,
      ...(shortStay ? { admissionFee: null, depositAmount: 0, stayEndsAt: stayEndsAt(shortStay) } : {}),
      ...(perDay && checkOutDay
        ? {
            billingCycle: "CALENDAR_MONTH",
            dailyRate: perDay.dailyRate,
            lastMonthCharge: "TILL_DAY",
            leavingNoticeAt: new Date(),
            leavingOn: checkOutDay,
            moveOutDate: checkOutDay,
          }
        : {}),
      ...(input.status === "ACTIVE" && arrivesLater(input.moveInDate) ? { status: "PENDING" } : {}),
      updatedBy: principal.userId,
    });
  } catch (error) {
    // Duplicate phone, validation failure — give the bed back rather than
    // leaking a unit of vacancy on every failed intake.
    if (heldBooking) {
      await returnHeldBed(heldBooking, input.roomType);
    } else {
      await releaseBedForRoomType(hostelId, input.roomType);
    }

    // Two intakes racing on the same number or mailbox land here; the check
    // above only narrows the window, the index is what actually closes it.
    if (isDuplicateKeyError(error)) {
      const field = duplicateKeyField(error);

      throw new ResidentServiceError(
        field === "email"
          ? `Someone is already registered here with the email ${email}.`
          : `Someone is already registered here with the phone ${input.phone}.`,
        field === "email" ? "RESIDENT_EMAIL_TAKEN" : "RESIDENT_PHONE_TAKEN",
        409,
      );
    }

    throw error;
  }

  /*
   * Everything from here down is bookkeeping *about* a resident who already
   * exists, and none of it may fail the registration.
   *
   * This is the defect an admin actually sees: the row is written, the bed is
   * spent, the confirmation email goes out — and the screen says the intake
   * failed, because something after the write threw. The admin then registers
   * them again and collects a duplicate-phone 409 over a resident who is sitting
   * in the list behind the dialog. An audit row that would not save, or a
   * referral link that could not be made, are both real and both worth knowing
   * about; neither is worth telling a hostel their resident was not admitted.
   */
  await nonFatal(() =>
    auditResidentAction(principal, hostelId, resident._id, "RESIDENT_CREATED", {
      roomType: input.roomType,
    }),
  );

  // A special fee is money: on the finance trail, with who set it and why.
  if (perDay && input.dailyRate !== undefined) {
    await nonFatal(() =>
      auditFinanceAction(principal, {
        action: "RESIDENT_DAILY_RATE_SET",
        amountAfter: input.dailyRate ?? 0,
        amountBefore: perDay.standardDailyRate ?? 0,
        entityId: resident._id,
        entityType: "Resident",
        hostelId,
        reason: input.feeReason,
        source: "RESIDENT_INTAKE",
      }),
    );
  }

  if (input.monthlyFee !== undefined && !perDay) {
    await nonFatal(() =>
      auditFinanceAction(principal, {
        action: "RESIDENT_MONTHLY_FEE_SET",
        amountAfter: input.monthlyFee ?? 0,
        amountBefore: quote.standardRent ?? 0,
        entityId: resident._id,
        entityType: "Resident",
        hostelId,
        reason: input.feeReason,
        source: "RESIDENT_INTAKE",
      }),
    );
  }

  // And each joining charge the desk changed, one row apiece, in order —
  // the finance chain hashes each row onto the one before it.
  for (const [action, after, before] of [
    ["RESIDENT_ADMISSION_FEE_SET", input.admissionFee, quote.standard?.admissionFee],
    ["RESIDENT_FORM_FEE_SET", input.formFee, quote.standard?.formFee],
    ["RESIDENT_DEPOSIT_SET", input.depositAmount, quote.standard?.depositAmount],
  ] as const) {
    if (after === undefined || after === before) continue;
    await nonFatal(() =>
      auditFinanceAction(principal, {
        action,
        amountAfter: after,
        amountBefore: before ?? 0,
        entityId: resident._id,
        entityType: "Resident",
        hostelId,
        reason: input.feeReason,
        source: "RESIDENT_INTAKE",
      }),
    );
  }

  if (scans.length) {
    await nonFatal(() => saveResidentDocuments(resident._id, hostelId, scans, principal.userId));
  }

  if (input.admissionFormId) {
    await nonFatal(() =>
      markAdmissionFormAdded(hostelId, input.admissionFormId as string, resident._id, principal),
    );
  }

  // The booking closes as moved in: no cancelling from here, the hostel's share falls due.
  if (heldBooking) {
    await nonFatal(() =>
      checkInBooking(heldBooking, { principal, residentId: resident._id, roomType: input.roomType }),
    );
  }

  const referral = input.referralCode
    ? await nonFatal(() =>
        linkReferralOnRegistration({
          code: input.referralCode as string,
          hostelId,
          joinedResidentId: resident._id,
          name: `${input.firstName} ${input.lastName}`.trim(),
          phone: input.phone,
          principal,
        }),
      )
    : null;

  // Last, and never fatally: the resident is registered by this point, so an
  // admission fee that cannot be invoiced is a reason returned to the screen,
  // not an error that tells the hostel their intake failed when it did not.
  const admission = shortStay
    ? { raised: false as const, reason: "A short stay is paid through its booking." }
    : await raiseAdmissionInvoice({
        dueDate: input.moveInDate,
        hostelId,
        principal,
        quote: input.billDeposit === false ? { ...quote, depositAmount: 0 } : quote,
        reason: input.feeReason,
        residentId: resident._id,
      });

  if (!shortStay && input.billDeposit === false && quote.depositAmount > 0) {
    await nonFatal(() =>
      auditFinanceAction(principal, {
        action: "RESIDENT_DEPOSIT_RECORDED",
        amountAfter: quote.depositAmount,
        amountBefore: 0,
        entityId: resident._id,
        entityType: "Resident",
        hostelId,
        reason: "Already collected — not billed",
        source: "RESIDENT_INTAKE",
      }),
    );
  }

  /*
   * And the rent for the month they are moving into — prorated from the move-in
   * day, so a 20 August intake owes twelve days rather than a whole month or,
   * as before this, nothing at all. Every month after this one is the cron's.
   */
  const firstMonth = shortStay
    ? { raised: false as const, reason: "A short stay is paid through its booking." }
    : await raiseFirstMonthInvoice({
        hostelId,
        moveInDate: input.moveInDate,
        principal,
        residentId: resident._id,
      });

  /*
   * No card, and nobody has an account on the form's email: it becomes their
   * login now, and the form their ID card just below.
   */
  const newLogin =
    account.reason === "NO_ACCOUNT" && email && !input.userResidentId
      ? await nonFatal(() => openResidentLogin(email, `${input.firstName} ${input.lastName}`))
      : null;

  const accountLink = await linkResidentAccount(
    resident as ResidentRecord,
    hostelId,
    principal,
    input.userResidentId,
    // The registration confirmation below replaces the linked-account mail.
    false,
    newLogin ?? account,
  );

  // No card scanned: the form they filled becomes their ID card.
  if (accountLink.linked && accountLink.userId && !input.userResidentId) {
    const cardHolder = accountLink.userId;

    afterResponse(() => cardFromAdmissionForm(resident._id, cardHolder));
  }

  /*
   * Last of all, and after the account link: the notification has to know
   * whether this resident has a login before it can tell them how to sign in,
   * and it pushes to that account's devices.
   *
   * **Off the response's critical path, and still guaranteed to run.** This is
   * four notifications, an Expo round trip and up to two emails — a second or
   * more of work that a warden standing at a desk with a resident in front of
   * them should not be made to watch, on the slowest write in the portal. But
   * it cannot simply be dropped on the floor either: an un-awaited promise on a
   * serverless platform dies with the invocation. `after()` is the one answer
   * that is both (`lib/after-response.ts`).
   */
  afterResponse(() =>
    notifyResidentRegistered({
      admissionFee: quote.admissionPayable > 0 ? quote.admissionPayable : null,
      depositAmount: resident.depositAmount ?? null,
      firstMonth: firstMonth.raised
        ? {
            amount: firstMonth.amount,
            dueDate: firstMonth.dueDate,
            invoiceId: firstMonth.invoiceId,
            period: firstMonth.period,
            prorated: quote.firstMonth?.prorated ?? false,
            referenceCode: firstMonth.referenceCode,
          }
        : null,
      hostelId,
      monthlyRent: quote.monthlyRent,
      resident: {
        _id: resident._id,
        email: resident.email,
        firstName: resident.firstName,
        lastName: resident.lastName,
        moveInDate: input.moveInDate,
        roomNumber: resident.roomNumber ?? null,
        roomType: input.roomType,
        userId: resident.userId,
      },
      newLogin: Boolean(newLogin?.userId && accountLink.linked),
      residentUserId: accountLink.userId ?? null,
    }),
  );

  /*
   * And how the hostel takes money, returned with the intake rather than looked
   * up afterwards.
   *
   * The two invoices above are the whole reason: they carry reference codes, and
   * a reference code is only worth allocating if the resident actually quotes it
   * on the transfer. The desk is the one moment where that can be guaranteed —
   * the resident is standing there. Sending them away to find the hostel's eSewa
   * id somewhere else is how a transfer arrives with no reference and lands in
   * the owner's review queue as an unidentifiable payment.
   *
   * Priced on what was actually raised, so the Fonepay personal-wallet cap is
   * judged against the sum the resident is being asked for today.
   *
   * Non-fatal like everything else past the write: a hostel that has not set up
   * a payment profile still registered a resident.
   */
  const howToPay = await nonFatal(() =>
    getHostelPayMethods(
      hostelId,
      (admission.raised ? admission.amount : 0) +
        (firstMonth.raised ? firstMonth.amount : 0),
    ),
  );

  return {
    accountLink,
    admission,
    firstMonth,
    howToPay,
    quote,
    referral,
    resident: await serializeOne(
      (accountLink.linked
        ? await ResidentModel.findById(resident._id).lean<ResidentRecord>()
        : resident) as ResidentRecord,
    ),
  };
}

/**
 * The login each resident on this page actually signs in with.
 *
 * `Resident.email` cannot answer this. It is what the hostel wrote down, and on
 * a scanned intake it is `primaryEmail` off the resident's profile form — which
 * is not necessarily the address on their account. A screen that printed it as
 * "their login" would be confidently wrong in exactly the case an admin needs it
 * to be right, so the account is read from the account.
 *
 * One query for the whole page, not one per row: this runs behind the resident
 * list, which is the most-opened screen in the portal.
 */
/**
 * The photo on each user's finished ID card. A resident registered off that card
 * (scan / typed ID) has no form photo, and a Google sign-in's image is only a
 * letter: the card photo is their face on the roll.
 */
async function findCardPhotos(userIds: Types.ObjectId[]) {
  if (userIds.length === 0) return new Map<string, Types.ObjectId>();

  const rows = await UserResidentProfileModel.find({
    completedAt: { $ne: null },
    isDeleted: { $ne: true },
    photoAssetId: { $ne: null },
    userId: { $in: userIds },
  })
    .select("userId photoAssetId")
    .lean<{ photoAssetId: Types.ObjectId; userId: Types.ObjectId }[]>();

  return new Map(rows.map((row) => [row.userId.toString(), row.photoAssetId]));
}

/** `serializeResident`, with the card photo when there is no form photo. */
function serializeWithCardPhoto(resident: ResidentRecord, cards: Map<string, Types.ObjectId>, monthlyRent: number | null) {
  const card = !resident.photoAssetId && resident.userId ? cards.get(resident.userId.toString()) : undefined;
  const row = serializeResident(resident, monthlyRent);

  return card ? { ...row, photo: residentPhotoPath(resident._id, card) } : row;
}

/**
 * What their own ID card holds — the citizenship / ID scan and a photographed
 * signature — added to the hostel's file on them, once each.
 */
async function withCardDocuments(
  userId: Types.ObjectId | null | undefined,
  documents: Awaited<ReturnType<typeof listResidentDocuments>>,
) {
  if (!userId) return documents;

  const card = await UserResidentProfileModel.findOne({ completedAt: { $ne: null }, isDeleted: { $ne: true }, userId })
    .select("idDocumentAssetId signatureAssetId")
    .lean<{ _id: Types.ObjectId; idDocumentAssetId?: Types.ObjectId | null; signatureAssetId?: Types.ObjectId | null } | null>();

  if (!card) return documents;

  const have = new Set(documents.map((document) => document.assetId));
  const extra = [
    { id: card.idDocumentAssetId, kind: "CARD_ID", label: "Citizenship or ID (from their ID card)" },
    { id: card.signatureAssetId, kind: "CARD_SIGNATURE", label: "Signature (from their ID card)" },
  ].flatMap(({ id, kind, label }) =>
    id && !have.has(id.toString())
      ? [{ assetId: id.toString(), id: `${card._id.toString()}-${kind}`, kind, label }]
      : [],
  );

  return [...documents, ...extra];
}

async function findResidentAccounts(residents: ResidentRecord[]) {
  const userIds = residents
    .map((resident) => resident.userId)
    .filter((userId): userId is Types.ObjectId => Boolean(userId));

  if (userIds.length === 0) {
    return new Map<string, ResidentAccount>();
  }

  const users = await UserModel.find({
    _id: { $in: userIds },
    isDeleted: { $ne: true },
  })
    .select("_id email image lastLoginAt name")
    .lean<{ _id: Types.ObjectId; email?: string; image?: string; lastLoginAt?: Date; name?: string }[]>();
  // lastLoginAt was once only stamped by password sign-in; a session row counts too.
  const opened = new Set(
    ((await SessionModel.distinct("userId", { userId: { $in: userIds } })) as Types.ObjectId[]).map(String),
  );

  return new Map(
    users.map((user) => [
      user._id.toString(),
      {
        email: user.email ?? "",
        /*
         * Their face. It is a URL, not bytes — `/api/v1/users/<id>/avatar` for
         * the photo they put on their ID card, or whatever their sign-in
         * provider stored. The card photo is the picture this product shows for
         * a person everywhere, so a roster row and their own header draw the
         * same one.
         */
        image: user.image ?? null,
        name: user.name ?? "",
        /** False until their first sign-in — the proof the login email is right. */
        signedIn: Boolean(user.lastLoginAt) || opened.has(user._id.toString()),
      },
    ]),
  );
}

export async function listResidents(query: ResidentListQuery, principal: ApiPrincipal) {
  await connectToDatabase();

  const filter: Record<string, unknown> = {
    isDeleted: false,
    ...scopedHostelFilter(principal, query.hostelId),
  };

  if (query.status) {
    filter.status = query.status;
  }

  if (query.residentType) {
    filter.residentType = query.residentType;
  }

  if (query.q) {
    // Escaped — the search box feeds this straight into a Mongo pattern.
    const pattern = new RegExp(escapeRegex(query.q), "i");
    filter.$or = [
      { firstName: pattern },
      { lastName: pattern },
      { phone: pattern },
      { email: pattern },
    ];
  }

  const { limit, skip } = paginationRange(query);

  const [residents, total] = await Promise.all([
    ResidentModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean<ResidentRecord[]>(),
    ResidentModel.countDocuments(filter),
  ]);

  const ids = residents.flatMap((resident) => (resident.userId ? [resident.userId] : []));
  const [accounts, cards, rentOf] = await Promise.all([findResidentAccounts(residents), findCardPhotos(ids), rentReader(residents)]);

  return {
    pagination: paginationMeta(query, total),
    residents: residents.map((resident) => ({
      ...serializeWithCardPhoto(resident, cards, rentOf(resident)),
      /*
       * `null` means no login — either nobody linked one, or the account behind
       * `userId` is gone. Both end the same way for the hostel: this person
       * cannot sign in, and needs an activation code.
       */
      account: resident.userId
        ? (accounts.get(resident.userId.toString()) ?? null)
        : null,
    })),
  };
}

export async function getResidentById(
  residentId: string,
  query: { hostelId?: string },
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal, query.hostelId);
  /*
   * The same join the list does, for one row. The dossier is where a warden
   * checks a record against a person, so it needs the same two things the list
   * needs: the address they actually sign in with, and their photograph.
   */
  const [accounts, cards, rentOf] = await Promise.all([
    findResidentAccounts([resident]),
    findCardPhotos(resident.userId ? [resident.userId] : []),
    rentReader([resident]),
  ]);
  const account = resident.userId ? (accounts.get(resident.userId.toString()) ?? null) : null;
  // Where our mail to them goes: `resolveResidentContact`.
  const mailedAt = resident.email || account?.email;

  return {
    resident: {
      ...serializeWithCardPhoto(resident, cards, rentOf(resident)),
      /** The application form, opened only here — never on the list. */
      details: openDetails(resident.detailsData),
      /** Citizenship / ID scans on file, opened by asset id through the staff-only file route. */
      documents: await withCardDocuments(resident.userId, await listResidentDocuments(resident._id)),
      account,
      ...(mailedAt && (await deadAddresses([mailedAt])).size > 0 ? { emailNotWorking: true } : {}),
    },
  };
}

/** Their admission-form photo, streamed for staff of their hostel. */
export async function readResidentPhoto(residentId: string, principal: ApiPrincipal) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal);

  const photo =
    resident.photoAssetId ??
    (resident.userId ? (await findCardPhotos([resident.userId])).get(resident.userId.toString()) : undefined);

  if (!photo) {
    throw new ResidentServiceError("No photo on file.", "PHOTO_MISSING", 404);
  }

  return streamCardPhoto(photo, {
    missing: "That photo is no longer available.",
    unavailable: "Could not load that photo right now.",
  });
}

export async function updateResident(
  residentId: string,
  input: ResidentUpdateInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal, input.hostelId);
  const residentUpdate = definedUpdate(input, ["hostelId"]);

  // Editing a phone onto one that is already on the roll would otherwise
  // surface as a raw duplicate-key 500.
  if (input.phone && input.phone !== resident.phone) {
    const phoneTaken = await ResidentModel.exists({
      _id: { $ne: resident._id },
      hostelId: resident.hostelId,
      isDeleted: false,
      phone: { $in: phoneVariants(input.phone) },
      status: { $ne: "MOVED_OUT" },
    });

    if (phoneTaken) {
      throw new ResidentServiceError(
        `Someone is already registered here with the phone ${input.phone}.`,
        "RESIDENT_PHONE_TAKEN",
        409,
      );
    }
  }

  // Same rule as intake, and for the same reason: the edit form is the other
  // door onto the roll, and a uniqueness rule that only one door enforces is
  // not a rule.
  const nextEmail = normalizedEmail(input.email);

  if (nextEmail && nextEmail !== normalizedEmail(resident.email)) {
    const emailTaken = await ResidentModel.exists({
      _id: { $ne: resident._id },
      email: nextEmail,
      hostelId: resident.hostelId,
      isDeleted: false,
      status: { $ne: "MOVED_OUT" },
    });

    if (emailTaken) {
      throw new ResidentServiceError(
        `Someone is already registered here with the email ${nextEmail}.`,
        "RESIDENT_EMAIL_TAKEN",
        409,
      );
    }
  }

  /*
   * A new address on a live resident is a new login. The admission form's email
   * is what their account was opened on, so editing only the row left a typo'd
   * login (ram@gmial.com) linked and the real person locked out for good.
   */
  const fromLogin = resident.userId
    ? normalizedEmail(
        (await UserModel.findOne({ _id: resident.userId, isDeleted: { $ne: true } }).select("email").lean<{ email?: string } | null>())?.email,
      )
    : "";
  const moveLogin =
    Boolean(nextEmail) &&
    nextEmail !== normalizedEmail(resident.email) &&
    (["ACTIVE", "PENDING", "SUSPENDED"] as string[]).includes(resident.status) &&
    fromLogin !== nextEmail;

  if (moveLogin) {
    await assertLoginCanMove(resident, nextEmail as string);
  }

  // Switching room type moves a unit of vacancy from one type to the other.
  // Done before the write so a full destination type aborts the whole update.
  if (input.roomType && input.roomType !== resident.roomType) {
    await moveBedBetweenRoomTypes(resident.hostelId, resident.roomType, input.roomType);
  }

  // A check-in date still ahead, before or after the change, decides whether they
  // are living here (`arrivesLater`).
  const redated =
    input.moveInDate !== undefined &&
    input.moveInDate.getTime() !== resident.moveInDate?.getTime() &&
    (resident.status === "ACTIVE" || resident.status === "PENDING") &&
    (arrivesLater(input.moveInDate) || arrivesLater(resident.moveInDate));

  let updatedResident = await ResidentModel.findOneAndUpdate(
    { _id: resident._id, isDeleted: false },
    {
      $set: {
        ...residentUpdate,
        ...(redated ? { status: "PENDING" } : {}),
        // A corrected email is a new question: whoever owns the new address has
        // not said "this is not me" yet (`residency-invite.service.ts`).
        ...(nextEmail && nextEmail !== normalizedEmail(resident.email)
          ? { accountLinkDeclinedAt: null, accountLinkDeclinedBy: null }
          : {}),
        // A new room type means their numbered room is no longer theirs; they
        // show under "No room yet" until a room of the new type is picked.
        ...(input.roomType && input.roomType !== resident.roomType
          ? { floor: null, roomId: null, roomNumber: null }
          : {}),
        updatedBy: principal.userId,
      },
    },
    { new: true },
  ).lean<ResidentRecord | null>();

  if (!updatedResident) {
    throw new ResidentServiceError("Resident was not found.", "RESIDENT_NOT_FOUND", 404);
  }

  await auditResidentAction(
    principal,
    resident.hostelId,
    resident._id,
    "RESIDENT_UPDATED",
  );
  await recordResidentHistory(
    resident.hostelId,
    resident._id,
    "STAFF",
    principal.userId,
    staffChanges(resident, updatedResident),
  );

  if (moveLogin) {
    updatedResident = (await relinkResidentLogin(updatedResident, principal, fromLogin ?? "")) ?? updatedResident;
  }

  /*
   * And the resident, if this moved them. Reads the record as it was before the
   * write, so a bed swap within one room type is told apart from a change of
   * room type — see `notifyResidentRoomChanged`, which stays quiet when neither
   * actually moved.
   */
  await notifyResidentRoomChanged({
    hostelId: resident.hostelId,
    previous: { roomType: resident.roomType },
    resident: updatedResident,
  });

  if (redated) {
    await rebookBills(resident, updatedResident.moveInDate, principal);

    if (!arrivesLater(updatedResident.moveInDate)) {
      const { resident: checkedIn } = await updateResidentStatus(
        residentId,
        { hostelId: resident.hostelId.toString(), status: "ACTIVE" },
        principal,
      );

      return { resident: checkedIn };
    }
  }

  return {
    resident: await serializeOne(updatedResident),
  };
}

/** Refuses a new login address that is staff, or lives at another hostel. */
async function assertLoginCanMove(resident: ResidentRecord, email: string) {
  const owners = await UserModel.find({ email, isDeleted: { $ne: true } })
    .select("role")
    .lean<{ _id: Types.ObjectId; role?: string }[]>();

  if (owners.some((owner) => owner.role !== "PUBLIC" && owner.role !== "RESIDENT")) {
    throw new ResidentServiceError("That email is a staff login. Use a different address.", "RESIDENT_EMAIL_STAFF", 409);
  }

  const live = await findLiveResidency(
    {
      emails: [email],
      userIds: owners.filter((owner) => !resident.userId?.equals(owner._id)).map((owner) => owner._id),
    },
    resident.hostelId,
  );

  if (live && live.residentId !== resident._id.toString()) {
    throw new ResidentServiceError(
      liveResidencyMessage(`${resident.firstName} ${resident.lastName}`, live),
      live.sameHostel ? "RESIDENT_ALREADY_HERE" : "RESIDENT_LIVES_ELSEWHERE",
      409,
    );
  }
}

/**
 * Moves the login to the row's new email: the old account leaves this hostel
 * (PUBLIC again when it lives nowhere else), the new one is opened if needed,
 * linked and sent the "you can sign in" mail. Never fails the edit.
 */
async function relinkResidentLogin(resident: ResidentRecord, principal: ApiPrincipal, from: string) {
  try {
    if (resident.userId) {
      await ResidentModel.updateOne({ _id: resident._id, userId: resident.userId }, { $unset: { userId: "" } });
      await releaseResidentAccount(resident.userId, resident.hostelId);
    }

    const unlinked = { ...resident, userId: undefined } as ResidentRecord;
    const account = await openResidentLogin(resident.email as string, `${resident.firstName} ${resident.lastName}`);
    const link = await linkResidentAccount(unlinked, resident.hostelId, principal, undefined, true, account);

    await auditResidentAction(principal, resident.hostelId, resident._id, "RESIDENT_ACCOUNT_RELINKED", {
      from,
      linked: link.linked,
      reason: link.reason,
      to: resident.email,
    });
  } catch (error) {
    logger.error("resident_relink_failed", { error, residentId: resident._id.toString() });
  }

  return ResidentModel.findOne({ _id: resident._id, isDeleted: false }).lean<ResidentRecord | null>();
}

export async function updateResidentStatus(
  residentId: string,
  input: ResidentStatusInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal, input.hostelId);

  // An old moved-out row brought back while the same person is already on the
  // roll again (scanned in as a new stay) would be a second live row — the
  // unique index refuses it, so say why instead of a raw 500.
  if (resident.status === "MOVED_OUT" && input.status !== "MOVED_OUT") {
    const email = normalizedEmail(resident.email);
    const current = await ResidentModel.findOne({
      _id: { $ne: resident._id },
      hostelId: resident.hostelId,
      isDeleted: false,
      status: { $ne: "MOVED_OUT" },
      ...(email ? { $or: [{ phone: resident.phone }, { email }] } : { phone: resident.phone }),
    })
      .select("firstName lastName")
      .lean<Pick<ResidentRecord, "firstName" | "lastName"> | null>();

    if (current) {
      throw new ResidentServiceError(
        `${current.firstName} ${current.lastName} is already on the roll again with this phone or email. Open that record instead.`,
        "RESIDENT_ALREADY_HERE",
        409,
      );
    }
  }

  // Checked in ahead of their date: they came today, so today is the date.
  const early = input.status === "ACTIVE" && arrivesLater(resident.moveInDate);

  // Back from a check-out: their bed was given up then, so it is taken again (MV-13).
  // A room type that is gone does not keep them out, as it does not on the way out.
  const tookBed =
    resident.status === "MOVED_OUT" && input.status !== "MOVED_OUT"
      ? await claimBedForRoomType(resident.hostelId, resident.roomType).then(
          () => true,
          (error: unknown) => {
            if (error instanceof CapacityError && error.errorCode === "ROOM_TYPE_NOT_FOUND") return false;
            throw error;
          },
        )
      : false;

  // Only from the status read above: two taps at once must not free one bed twice.
  const updatedResident = await ResidentModel.findOneAndUpdate(
    { _id: resident._id, isDeleted: false, status: resident.status },
    {
      $set: {
        ...(early ? { moveInDate: hostelToday() } : {}),
        status: input.status,
        updatedBy: principal.userId,
      },
    },
    { new: true },
  ).lean<ResidentRecord | null>();

  if (!updatedResident) {
    if (tookBed) await releaseBedForRoomType(resident.hostelId, resident.roomType);

    throw new ResidentServiceError(
      "This resident was just changed by someone else. Open them again.",
      "RESIDENT_CHANGED",
      409,
    );
  }

  // Moving out frees their bed. Guarded on the previous status so re-saving an
  // already MOVED_OUT resident does not hand back a second bed.
  if (input.status === "MOVED_OUT" && resident.status !== "MOVED_OUT") {
    await releaseBedForRoomType(resident.hostelId, resident.roomType);
    await releaseResidentAccount(resident.userId, resident.hostelId);

    // The same leaving-month rule the move-out sheet applies, on the hostel's default.
    const leftOn = hostelToday();
    const charge = await defaultLastMonthCharge(resident.hostelId);

    await ResidentModel.updateOne(
      { _id: resident._id },
      { $set: { lastMonthCharge: charge, moveOutDate: leftOn } },
    );
    await nonFatal(() => settleLeavingMonth(resident, leftOn, charge, principal));
  }

  if (early) {
    await rebookBills(resident, updatedResident.moveInDate, principal);
  }

  /*
   * Admitting somebody who was registered as `PENDING` bills their move-in
   * month, which the intake could not: `findBillableResidents` bills the
   * admitted only, so a pending intake correctly raised no rent invoice and this
   * is where it becomes owed.
   *
   * **Only for a month that has not ended.** A resident pending since June and
   * admitted in September would otherwise be handed a retroactive June invoice
   * by a status change nobody connected to billing — a surprise charge produced
   * by a dropdown. From the month they are actually admitted onward, the cron
   * has them.
   *
   * Idempotent, so a resident who was already billed at intake and is toggled
   * ACTIVE → SUSPENDED → ACTIVE is not billed twice; the run reports
   * `ALREADY_BILLED` and nothing is written.
   */
  const firstMonth =
    input.status === "ACTIVE" &&
    (resident.status !== "ACTIVE" || early) &&
    updatedResident.moveInDate &&
    periodOfDate(updatedResident.moveInDate) >= periodOfDate(new Date())
      ? await raiseFirstMonthInvoice({
          hostelId: resident.hostelId,
          moveInDate: updatedResident.moveInDate,
          principal,
          residentId: resident._id,
        })
      : null;

  // Marking someone active by hand has to give them a working login too,
  // otherwise the status says ACTIVE while their account is still PUBLIC and
  // signing in drops them on the public home page. Residents created before
  // auto-linking existed reach their portal through exactly this path.
  // A move-out handed their login back to public; coming back takes it again.
  const returning =
    input.status === "ACTIVE" && resident.status === "MOVED_OUT" && resident.userId
      ? await UserModel.findOne({ _id: resident.userId, isDeleted: { $ne: true } })
          .select("_id email")
          .lean<{ _id: Types.ObjectId; email?: string } | null>()
      : null;
  const accountLink =
    input.status === "ACTIVE" && (!resident.userId || returning?.email)
      ? await linkResidentAccount(
          updatedResident,
          resident.hostelId,
          principal,
          undefined,
          true,
          returning?.email
            ? { email: returning.email.trim().toLowerCase(), userId: returning._id }
            : undefined,
        )
      : { emailed: false, linked: Boolean(resident.userId) };

  await auditResidentAction(
    principal,
    resident.hostelId,
    resident._id,
    "RESIDENT_STATUS_UPDATED",
    { status: input.status },
  );

  /*
   * Hoisted out of the return so the notification below can use it too.
   *
   * It matters which copy: `linkResidentAccount` may have just given this
   * resident their first `userId`, and that write does not land on
   * `updatedResident`. Notifying from the stale copy would silently skip the one
   * case where somebody is being admitted *and* handed their login in the same
   * action — which is the most useful moment in this whole function to reach
   * them.
   */
  const finalResident =
    accountLink.linked && !resident.userId
      ? ((await ResidentModel.findById(resident._id).lean<ResidentRecord>()) ??
        updatedResident)
      : updatedResident;

  await notifyResidentStatusChanged({
    hostelId: resident.hostelId,
    previousStatus: resident.status,
    resident: finalResident,
    status: input.status,
  });

  return {
    accountLink,
    firstMonth,
    resident: await serializeOne(finalResident),
  };
}

/**
 * Guardian + emergency records already on file for a resident. When the intake
 * form was filled from a resident ID these exist from the moment the resident
 * is created, so the admin panel can show them instead of a blank form.
 */
export async function listResidentContacts(
  residentId: string,
  query: { hostelId?: string },
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal, query.hostelId);
  const [guardians, emergencyContacts] = await Promise.all([
    GuardianModel.find({ residentId: resident._id })
      .sort({ isPrimary: -1, createdAt: 1 })
      .lean<GuardianRecord[]>(),
    EmergencyContactModel.find({ residentId: resident._id })
      .sort({ isPrimary: -1, createdAt: 1 })
      .lean<EmergencyContactRecord[]>(),
  ]);

  return {
    emergencyContacts: emergencyContacts.map(serializeEmergencyContact),
    guardians: guardians.map(serializeGuardian),
  };
}

/**
 * Soft-deletes a resident and hands their bed back. Soft because payments,
 * complaints and audit rows still reference the id; every read path already
 * filters on `isDeleted: false`.
 */
export async function deleteResident(
  residentId: string,
  query: { hostelId?: string },
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal, query.hostelId);

  const removed = await ResidentModel.updateOne(
    { _id: resident._id, isDeleted: false },
    {
      $set: {
        deletedAt: new Date(),
        deletedBy: principal.userId,
        isDeleted: true,
        updatedBy: principal.userId,
      },
    },
  );

  // Removed by another tap, which freed the bed.
  if (removed.matchedCount === 0) {
    throw new ResidentServiceError("Resident was not found.", "RESIDENT_NOT_FOUND", 404);
  }

  // A resident who already moved out gave their bed back then; releasing again
  // would invent a unit of vacancy.
  if (resident.status !== "MOVED_OUT") {
    await releaseBedForRoomType(resident.hostelId, resident.roomType);
  }

  // A guardian's view of this resident goes with the profile. Left ACTIVE or
  // USED, the row keeps matching the guardian's login and their dashboard 404s
  // on a ward who is no longer here. A guardian left with no ward is handed back
  // the account they had before, the same as the resident's own below.
  const liveGuardianAccess = {
    hostelId: resident.hostelId,
    residentId: resident._id,
    status: { $in: ["ACTIVE", "USED"] },
  };
  const guardianUserIds = await GuardianAccessModel.distinct("userId", liveGuardianAccess);

  await GuardianAccessModel.updateMany(liveGuardianAccess, {
    $set: { status: "REVOKED" },
    $unset: { invitationToken: "" },
  });
  await releaseGuardianAccounts(guardianUserIds, resident.hostelId);

  // The account outlives the resident profile: losing your room does not lose
  // you your login, only this hostel — and the RESIDENT role once they live
  // nowhere.
  await releaseResidentAccount(resident.userId, resident.hostelId);

  await auditResidentAction(
    principal,
    resident.hostelId,
    resident._id,
    "RESIDENT_DELETED",
    {
      roomType: resident.roomType,
      status: resident.status,
    },
  );

  return {
    residentId: resident._id.toString(),
  };
}

export async function addGuardian(
  residentId: string,
  input: GuardianCreateInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal);
  const guardian = await GuardianModel.create({
    ...input,
    hostelId: resident.hostelId,
    residentId: resident._id,
  });

  await notifyGuardianOfRegistration(resident, input);

  return {
    guardian: serializeGuardian(guardian as GuardianRecord),
    resident: await serializeOne(resident),
  };
}

/**
 * Tells a newly attached guardian that their ward lives at this hostel.
 *
 * **Hooked here rather than to the registration**, and that is the whole
 * design. A scanned intake writes the resident first and their guardian records
 * afterwards (`attachContacts` in the mobile intake), so at the moment of
 * registration there is no guardian to write to — a registration-time send would
 * have reached nobody in the case it was built for. Attaching the guardian is
 * the first moment the address exists, and it fires once per guardian whether
 * they arrived with the intake or a fortnight later.
 *
 * Silent for a guardian with no email, and for a resident who has already moved
 * out — adding a historical contact to a closed record is not news.
 *
 * Never throws: the guardian record is already written, and a bounced mail must
 * not report failure over a contact the hostel can see on the screen.
 */
async function notifyGuardianOfRegistration(
  resident: ResidentRecord,
  guardian: GuardianCreateInput,
) {
  if (!guardian.email || resident.status === "MOVED_OUT") {
    return;
  }

  try {
    const hostel = await HostelModel.findById(resident.hostelId)
      .select("contact name")
      .lean<{ contact?: { phone?: string }; name?: string } | null>();

    const email = wardRegisteredEmail({
      guardianName: `${guardian.firstName} ${guardian.lastName}`.trim(),
      hostelName: hostel?.name ?? "the hostel",
      hostelPhone: hostel?.contact?.phone ?? null,
      moveInDate: resident.moveInDate ?? null,
      relation: guardian.relation,
      residentName: `${resident.firstName} ${resident.lastName}`.trim(),
      roomType: resident.roomType ?? null,
    });

    await sendEmail({ hostelId: String(resident.hostelId), to: guardian.email, ...email });
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "guardian_registration_email_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown email error",
        residentId: resident._id.toString(),
      }),
    );
  }
}

export async function addEmergencyContact(
  residentId: string,
  input: EmergencyContactCreateInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal);
  const emergencyContact = await EmergencyContactModel.create({
    ...input,
    hostelId: resident.hostelId,
    residentId: resident._id,
  });

  return {
    emergencyContact: serializeEmergencyContact(
      emergencyContact as EmergencyContactRecord,
    ),
    resident: await serializeOne(resident),
  };
}

/**
 * Staff upload a resident's citizenship / ID scan, for one who has not uploaded it
 * themselves. A new scan of a kind replaces the old one: the file holds one of each.
 */
export async function addResidentDocuments(
  residentId: string,
  documents: AdmissionDocument[],
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const resident = await findResidentForPrincipal(residentId, principal);
  const scans = await claimAdmissionDocuments(documents, resident.hostelId);

  await ResidentDocumentModel.deleteMany({
    documentType: { $in: scans.map((scan) => scan.kind) },
    residentId: resident._id,
  });
  await saveResidentDocuments(resident._id, resident.hostelId, scans, principal.userId);

  return getResidentById(residentId, {}, principal);
}

/** Why this email can't register a resident here, or null: the register form's live check. */
export async function emailInUse(hostelId: Types.ObjectId | string, raw: string): Promise<string | null> {
  const email = raw.trim().toLowerCase();

  if (!email.includes("@") || email.length > 254) return null;

  await connectToDatabase();
  const hostel = new Types.ObjectId(String(hostelId));
  const dup = await ResidentModel.findOne({
    email,
    hostelId: hostel,
    isDeleted: { $ne: true },
    status: { $ne: "MOVED_OUT" },
  })
    .select("firstName lastName")
    .lean<{ firstName?: string; lastName?: string } | null>();

  if (dup) return `This email is already used by ${`${dup.firstName ?? ""} ${dup.lastName ?? ""}`.trim()} in your hostel.`;

  const live = await findLiveResidency({ emails: [email], userIds: [] }, hostel);

  if (!live) return null;

  return live.sameHostel
    ? "This email is already used by a resident of your hostel."
    : `This email is already used by someone living at ${live.hostelName}.`;
}
