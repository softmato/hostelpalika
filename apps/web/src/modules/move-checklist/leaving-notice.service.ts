import { Types } from "mongoose";
import { z } from "zod";

import { noticePhrase } from "@hostel/shared/calendar/notice";
import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { addBsMonths, bsCycleBounds, bsDayOfMonth, bsPeriodOf, formatBsDate, hostelCalendarDay, hostelToday } from "@/lib/hostel-day";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";
import { getMoneyRules } from "@/modules/finance/money-rules.service";
import { restateStayBills, type StayResident } from "@/modules/finance/stay-bills";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { findCurrentResident } from "@/modules/residents/resident-access";
import { resolveHostelStaffUserIds } from "@/modules/residents/resident-notify";
import { ResidentModel } from "@hostel/db/models/Resident";

/**
 * A resident's move-out notice (field review E5).
 *
 * The resident names the day; nobody approves it. The day must be at least the
 * hostel's notice ahead (Money rules: days or BS months), and the server is what enforces it.
 * Giving notice sets `moveOutDate` with `TILL_DAY`, so the billing run already
 * stops the rent on that day; the move-out checklist on the day cuts any bill
 * raised before and finishes the rest. Cancelling clears all of it.
 */

const DAY = 24 * 60 * 60 * 1000;

export const leavingNoticeSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a day."),
  reason: z.string().trim().max(300).optional(),
});

const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The first day a resident may name: today plus the hostel's notice. A month is
 * the same day of the next Nepali month (its last day when that one is shorter).
 */
export function earliestLeavingDay(today: Date, noticeDays: number, noticeMonths = 0): Date {
  if (noticeMonths > 0) {
    return bsCycleBounds(addBsMonths(bsPeriodOf(today), noticeMonths), bsDayOfMonth(today)).start;
  }

  return new Date(today.getTime() + Math.max(noticeDays, 0) * DAY);
}

type NoticeResident = {
  _id: Types.ObjectId;
  /** A per-day stay's rate (Phase F): its check-out day is the desk's, not the guest's. */
  dailyRate?: number | null;
  firstName: string;
  hostelId: Types.ObjectId;
  lastName: string;
  leavingOn?: Date | null;
  leavingReason?: string | null;
  userId?: Types.ObjectId;
};

async function snapshot(resident: NoticeResident) {
  const { moveOutNoticeDays, moveOutNoticeMonths = 0 } = await getMoneyRules(resident.hostelId);
  const today = hostelToday();
  const earliest = earliestLeavingDay(today, moveOutNoticeDays, moveOutNoticeMonths);

  return {
    earliest: dayKey(earliest),
    leavingOn: resident.leavingOn ? dayKey(resident.leavingOn) : null,
    leavingOnLabel: resident.leavingOn ? formatBsDate(resident.leavingOn) : null,
    // In months the count of days moves with the calendar; sent so an older app still names the wait.
    noticeDays: moveOutNoticeMonths ? Math.round((earliest.getTime() - today.getTime()) / DAY) : moveOutNoticeDays,
    ...(moveOutNoticeMonths ? { noticeMonths: moveOutNoticeMonths } : {}),
    reason: resident.leavingReason ?? null,
  };
}

export async function getMyLeavingNotice(principal: ApiPrincipal) {
  await connectToDatabase();

  return snapshot((await findCurrentResident(principal)) as unknown as NoticeResident);
}

async function tellStaff(resident: NoticeResident, title: string, body: string) {
  const staff = await resolveHostelStaffUserIds(resident.hostelId).catch(() => [] as string[]);

  await Promise.all(
    staff.map((userId) =>
      createInAppNotification({
        actionUrl: "/hostel-admin/residents",
        body,
        category: "ACCOUNT",
        data: { residentId: resident._id.toString(), type: "RESIDENT_LEAVING" },
        hostelId: resident.hostelId.toString(),
        title,
        userId,
      }).catch(() => null),
    ),
  );
}

const name = (resident: NoticeResident) => `${resident.firstName} ${resident.lastName}`.trim();

export async function giveLeavingNotice(
  principal: ApiPrincipal,
  input: z.infer<typeof leavingNoticeSchema>,
) {
  await connectToDatabase();

  const resident = (await findCurrentResident(principal)) as unknown as NoticeResident;

  if (typeof resident.dailyRate === "number") {
    throw new LeavingNoticeError("Your check-out day is set by the hostel. Ask at the desk to change it.", "STAY_CHECKOUT_BY_DESK");
  }

  const day = new Date(`${input.date}T00:00:00.000Z`);
  const { moveOutNoticeDays, moveOutNoticeMonths = 0 } = await getMoneyRules(resident.hostelId);
  const earliest = earliestLeavingDay(hostelToday(), moveOutNoticeDays, moveOutNoticeMonths);

  if (Number.isNaN(day.getTime()) || day < earliest) {
    throw new LeavingNoticeError(
      moveOutNoticeDays > 0 || moveOutNoticeMonths > 0
        ? `This hostel needs ${noticePhrase(moveOutNoticeDays, moveOutNoticeMonths)}. The earliest day is ${formatBsDate(earliest)}. Leaving sooner? Ask your warden.`
        : "Pick today or a later day.",
    );
  }

  const changed = Boolean(resident.leavingOn);

  await ResidentModel.updateOne(
    { _id: resident._id },
    {
      $set: {
        lastMonthCharge: "TILL_DAY",
        leavingNoticeAt: new Date(),
        leavingOn: day,
        leavingReason: input.reason || null,
        moveOutDate: day,
      },
    },
  );

  const updated = { ...resident, leavingOn: day, leavingReason: input.reason || null };

  await tellStaff(
    updated,
    changed ? `${name(resident)} changed their leaving day` : `${name(resident)} is leaving`,
    `Leaving on ${formatBsDate(day)}.${input.reason ? ` ${input.reason}` : ""}`,
  );

  return snapshot(updated);
}

export async function cancelLeavingNotice(principal: ApiPrincipal) {
  await connectToDatabase();

  const resident = (await findCurrentResident(principal)) as unknown as NoticeResident;

  if (!resident.leavingOn) return snapshot(resident);

  if (typeof resident.dailyRate === "number") {
    throw new LeavingNoticeError("Your check-out day is set by the hostel. Ask at the desk to change it.", "STAY_CHECKOUT_BY_DESK");
  }


  await ResidentModel.updateOne(
    { _id: resident._id },
    {
      $set: { lastMonthCharge: null, leavingOn: null, leavingReason: null, moveOutDate: null },
    },
  );
  await tellStaff(resident, `${name(resident)} is staying`, "They cancelled their check-out notice.");

  return snapshot({ ...resident, leavingOn: null, leavingReason: null });
}

/** Residents still here whose leaving day is today or already past — the warden's "Leaving today". */
export async function listLeavingToday(hostelId: Types.ObjectId | string) {
  await connectToDatabase();

  const rows = await ResidentModel.find({
    hostelId,
    isDeleted: { $ne: true },
    leavingOn: { $lte: hostelToday() },
    status: "ACTIVE",
  })
    .select("firstName lastName leavingOn roomNumber")
    .lean<{ _id: Types.ObjectId; firstName: string; lastName: string; leavingOn: Date; roomNumber?: string }[]>();

  return rows.map((row) => ({
    id: row._id.toString(),
    leavingOn: dayKey(row.leavingOn),
    name: `${row.firstName} ${row.lastName}`.trim(),
    roomNumber: row.roomNumber ?? null,
  }));
}

/**
 * The day before and on the day: push to the resident and the hostel's staff.
 * After the day, staff keep being reminded until someone moves them out. Rides
 * the payment-reminders cron (twice a day). Never throws.
 */
export async function sendLeavingReminders(now = new Date()) {
  await connectToDatabase();

  const today = hostelToday(now);
  const tomorrow = new Date(today.getTime() + DAY);
  const rows = await ResidentModel.find({
    isDeleted: { $ne: true },
    leavingOn: { $lte: tomorrow },
    status: "ACTIVE",
  })
    .select("firstName hostelId lastName leavingOn userId")
    .lean<NoticeResident[]>();

  let sent = 0;

  for (const resident of rows) {
    const when = resident.leavingOn!.getTime() === tomorrow.getTime() ? "tomorrow" : "today";
    const overdue = resident.leavingOn! < today;

    if (resident.userId && !overdue) {
      await createInAppNotification({
        actionUrl: "/resident/dashboard",
        body: `You are checking out ${when}. Settle anything still owed with the hostel.`,
        category: "ACCOUNT",
        data: { type: "RESIDENT_LEAVING" },
        hostelId: resident.hostelId.toString(),
        title: when === "today" ? "Checking out today" : "Checking out tomorrow",
        userId: resident.userId.toString(),
      }).catch(() => null);
    }

    await tellStaff(
      resident,
      overdue ? `${name(resident)} has not been checked out` : `${name(resident)} leaves ${when}`,
      overdue
        ? `They left on ${formatBsDate(resident.leavingOn!)}. Open Check out to finish.`
        : `Open Check out on ${when === "today" ? "Home" : "their page"} to finish.`,
    );
    sent += 1;
  }

  return { leavingReminders: sent };
}

/**
 * Staff set, move or clear a resident's leaving day, without the notice rule —
 * that rule binds the resident, not the office. The case it exists for: notice
 * for the 10th, an emergency, gone on the 7th. Today or a past day is a
 * check-out, which Check out does. Go twin: `SetLeaving` in hostelresidents.
 */
export async function setResidentLeavingDay(
  residentId: string,
  date: string | null,
  principal: ApiPrincipal,
  requestedHostelId?: string,
) {
  await connectToDatabase();

  if (!Types.ObjectId.isValid(residentId)) throw new StaffLeavingError("Resident was not found.", "RESIDENT_NOT_FOUND", 404);

  const resident = await ResidentModel.findOne({
    _id: residentId,
    hostelId: resolveAdminHostelId(principal, requestedHostelId),
    isDeleted: false,
  })
    .select("bedType billFrom dailyRate firstName hostelId lastName leavingOn moveInDate roomType status userId")
    .lean<
      | (NoticeResident & {
          bedType?: StayResident["bedType"];
          billFrom?: Date | null;
          dailyRate?: number | null;
          leavingOn?: Date | null;
          moveInDate?: Date | null;
          roomType?: string;
          status: string;
          userId?: Types.ObjectId | null;
        })
      | null
    >();

  if (!resident) throw new StaffLeavingError("Resident was not found.", "RESIDENT_NOT_FOUND", 404);
  if (resident.status !== "ACTIVE") {
    throw new StaffLeavingError("Only someone living here has a leaving day.", "RESIDENT_NOT_ACTIVE", 409);
  }

  const tell = (body: string) =>
    resident.userId
      ? createInAppNotification({
          actionUrl: "/resident/leaving",
          body,
          category: "ACCOUNT",
          data: { residentId: resident._id.toString(), type: "LEAVING_DAY_SET" },
          hostelId: resident.hostelId.toString(),
          title: "Leaving day",
          userId: resident.userId.toString(),
        }).catch(() => null)
      : null;

  // A per-day stay is billed to its check-out day (Phase F): it can move, never vanish.
  const perDay = typeof resident.dailyRate === "number";

  if (date === null && perDay) {
    throw new StaffLeavingError("A per-day stay needs a check-out day. Move it instead.", "STAY_NEEDS_CHECKOUT", 400);
  }

  if (date === null) {
    await ResidentModel.updateOne(
      { _id: resident._id },
      { $set: { lastMonthCharge: null, leavingOn: null, leavingReason: null, moveOutDate: null, updatedBy: principal.userId } },
    );
    await tell("Your leaving day was cleared. You are staying.");

    return { leavingOn: null };
  }

  const day = new Date(`${date}T00:00:00.000Z`);

  if (Number.isNaN(day.getTime())) throw new StaffLeavingError("Pick a day.", "VALIDATION_ERROR", 400);
  if (day <= hostelToday()) {
    throw new StaffLeavingError("That day is today or past. Check them out instead.", "LEAVING_DAY_PAST", 400);
  }
  if (resident.moveInDate && day < hostelCalendarDay(resident.moveInDate)) {
    throw new StaffLeavingError("They can't leave before the day they checked in.", "MOVE_OUT_BEFORE_MOVE_IN", 400);
  }

  await ResidentModel.updateOne(
    { _id: resident._id },
    {
      $set: {
        lastMonthCharge: "TILL_DAY",
        leavingOn: day,
        moveOutDate: day,
        updatedBy: principal.userId,
        ...(resident.leavingOn ? {} : { leavingNoticeAt: new Date() }),
      },
    },
  );
  if (perDay) {
    await restateStayBills({ ...resident, moveOutDate: day } as StayResident, principal);
    await tell(`Your check-out day is now ${formatBsDate(day)}. Your bill follows the nights.`);
  } else {
    await tell(`Your leaving day is now ${formatBsDate(day)}. Rent stops that day.`);
  }

  return { leavingOn: day.toISOString() };
}

export class StaffLeavingError extends Error {
  constructor(
    message: string,
    readonly errorCode: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class LeavingNoticeError extends Error {
  readonly status = 400;

  constructor(
    message: string,
    readonly errorCode = "LEAVING_TOO_SOON",
  ) {
    super(message);
  }
}
