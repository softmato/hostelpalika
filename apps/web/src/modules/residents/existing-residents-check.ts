import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { phoneKey } from "@/lib/phone-key";
import { addBsMonths, bsPeriodBounds, formatBsPeriod } from "@/lib/hostel-day";
import { computeInvoiceAmount } from "@/modules/finance/fee-schedule.service";
import type { BillPreview, CheckedRow, CheckResult, ListRow, NumberedRoom, RoomTypeSummary, RowField, RowProblem } from "@/lib/residents/existing-residents.types";
export type { NumberedRoom } from "@/lib/residents/existing-residents.types";
export type { ListRow, RowField, RowProblem, BillPreview, CheckedRow, RoomTypeSummary, CheckResult } from "@/lib/residents/existing-residents.types";

/**
 * "Check list" for the existing-residents list (docs/EXISTING_RESIDENTS.md, item 4).
 *
 * Pure: every lookup is done by the caller and handed in as `CheckContext`, so
 * each rule is a test without a database. The words are the screen's words —
 * plain English a hostel owner in Nepal reads without a dictionary, and each one
 * says what to do, not only what is wrong.
 */

/** How far back "Rent paid till" may go. Older money goes in Old dues. */
export const MAX_MONTHS_BACK = 12;
/** How far ahead — a year paid in advance is real, more than that is a typo. */
export const MAX_MONTHS_AHEAD = 12;


export type RoomTypeContext = {
  /** Null when neither the room list nor the rate card prices this room. */
  monthlyRent: number | null;
  roomType: string;
  vacantBeds: number;
};


export type CheckContext = {
  currentPeriod: string;
  /**
   * The hostel's numbered rooms when Floor & room is on and any room exists —
   * then every line needs one (docs/FIELD_FIXES_2026_10.md §3). Left out where
   * the room is picked later: a resident's own join request.
   */
  numberedRooms?: NumberedRoom[] | null;
  /** Residents of *other* hostels, by lower-case email → that hostel's name. */
  livingElsewhere: Map<string, string>;
  roomTypes: RoomTypeContext[];
  /** This hostel's own residents, by email → their name. */
  takenEmails: Map<string, string>;
  /** This hostel's own residents, by phone → their name. */
  takenPhones: Map<string, string>;
};







const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sameRoomType(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function splitFullName(fullName: string): { firstName: string; lastName: string } | null {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);

  if (parts.length < 2) {
    return null;
  }

  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1]! };
}

export function monthLabel(period: string) {
  return (formatBsPeriod(period) || period).replace(/\s*BS$/, "");
}

/**
 * The line's numbered room, and the room type it really is: a room number on its
 * own is enough — its type is the room's.
 */
export function roomOfRow(row: Pick<ListRow, "roomNumber" | "roomType">, rooms: NumberedRoom[] | null | undefined) {
  const number = row.roomNumber.trim().toLowerCase();
  const room = number && rooms ? (rooms.find((candidate) => candidate.number.toLowerCase() === number) ?? null) : null;

  return { room, roomType: row.roomType.trim() || room?.roomType || "" };
}

/** The day billing counts a resident from: their joined date, or the start of the paid month. */
export function moveInDateFor(row: Pick<ListRow, "joinedDate" | "paidTill">): Date | null {
  if (row.joinedDate) {
    return new Date(row.joinedDate);
  }

  return row.paidTill ? bsPeriodBounds(row.paidTill.slice(0, 7)).start : null;
}

/** Every month after `paidTill` up to and including `currentPeriod`. */
export function unpaidMonths(paidTill: string, currentPeriod: string): string[] {
  const months: string[] = [];

  for (let period = addBsMonths(paidTill, 1); period <= currentPeriod; period = addBsMonths(period, 1)) {
    months.push(period);
  }

  return months;
}

export function checkExistingResidents(rows: ListRow[], context: CheckContext): CheckResult {
  const oldest = addBsMonths(context.currentPeriod, -MAX_MONTHS_BACK);
  const newest = addBsMonths(context.currentPeriod, MAX_MONTHS_AHEAD);
  const firstLineWithPhone = new Map<string, number>();
  const firstLineWithEmail = new Map<string, number>();
  const summaries = new Map<string, RoomTypeSummary>();
  const listProblems: string[] = [];
  const numbered = context.numberedRooms?.length ? context.numberedRooms : null;
  // Beds this list has already put into each numbered room.
  const placed = new Map<string, number>();

  for (const room of context.roomTypes) {
    summaries.set(room.roomType.toLowerCase(), {
      freeBeds: room.vacantBeds,
      inList: 0,
      roomType: room.roomType,
    });
  }

  if (context.roomTypes.length === 0) {
    listProblems.push("This hostel has no room types yet. Add rooms first.");
  }

  const checked = rows.map((row, index): CheckedRow => {
    const line = index + 1;

    if (row.residentId) {
      return { added: true, bills: null, id: row.id, problems: [], rent: null };
    }

    const problems: RowProblem[] = [];
    const add = (field: RowField, message: string) => problems.push({ field, message });

    if (!row.fullName.trim()) {
      add("fullName", "Write the full name.");
    } else if (!splitFullName(row.fullName)) {
      add("fullName", "Write first and last name.");
    }

    const phoneDigits = row.phone.replace(/\D/g, "");
    const samePhone = phoneKey(row.phone);

    if (!row.phone.trim()) {
      add("phone", "Write the phone number.");
    } else if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      add("phone", "This phone number looks wrong.");
    } else if (firstLineWithPhone.has(samePhone)) {
      add("phone", `Same phone as line ${firstLineWithPhone.get(samePhone)}.`);
    } else if (context.takenPhones.has(samePhone)) {
      add("phone", `${context.takenPhones.get(samePhone)} already uses this phone in this hostel.`);
    } else {
      firstLineWithPhone.set(samePhone, line);
    }

    const email = row.email.trim().toLowerCase();

    if (email) {
      if (!EMAIL.test(email)) {
        add("email", "This email looks wrong.");
      } else if (firstLineWithEmail.has(email)) {
        add("email", `Same email as line ${firstLineWithEmail.get(email)}.`);
      } else if (context.takenEmails.has(email)) {
        add("email", `${context.takenEmails.get(email)} already uses this email in this hostel.`);
      } else if (context.livingElsewhere.has(email)) {
        add(
          "email",
          `This person is already living in ${context.livingElsewhere.get(email)}. They must check out there first.`,
        );
      } else {
        firstLineWithEmail.set(email, line);
      }
    }

    const { room: numberedRoom, roomType } = roomOfRow(row, numbered);
    const room = context.roomTypes.find((candidate) => sameRoomType(candidate.roomType, roomType));

    if (!roomType) {
      add("roomType", "Choose a room type.");
    } else if (!room) {
      add("roomType", `"${roomType}" is not a room type in this hostel.`);
    } else {
      summaries.get(room.roomType.toLowerCase())!.inList += 1;
    }

    if (numbered) {
      if (!row.roomNumber.trim()) {
        add("roomNumber", "Pick their room.");
      } else if (!numberedRoom) {
        add("roomNumber", `There is no room ${row.roomNumber.trim()} in this hostel.`);
      } else if (room && !sameRoomType(numberedRoom.roomType, room.roomType)) {
        add("roomNumber", `Room ${numberedRoom.number} is ${roomTypeLabel(numberedRoom.roomType)}, not ${roomTypeLabel(room.roomType)}.`);
      } else {
        const taken = (placed.get(numberedRoom.id) ?? 0) + 1;

        placed.set(numberedRoom.id, taken);

        if (taken > numberedRoom.free) {
          add(
            "roomNumber",
            numberedRoom.free === 0
              ? `Room ${numberedRoom.number} is full.`
              : `Room ${numberedRoom.number} has ${numberedRoom.free} free ${numberedRoom.free === 1 ? "bed" : "beds"}; more lines than that are in it.`,
          );
        }
      }
    }

    // A sheet row may carry a day (`2083-09-10`); the month is what these checks read.
    const paidMonth = row.paidTill ? row.paidTill.slice(0, 7) : null;

    if (!paidMonth) {
      add("paidTill", "Choose if this month's rent is paid, or how many months are due.");
    } else if (paidMonth < oldest) {
      add(
        "paidTill",
        `More than ${MAX_MONTHS_BACK} months due. Put the older money in Old dues.`,
      );
    } else if (paidMonth > newest) {
      add("paidTill", `Paid more than ${MAX_MONTHS_AHEAD} months ahead. Check the month.`);
    }

    if (row.joinedDate) {
      const joined = new Date(row.joinedDate);

      if (Number.isNaN(joined.getTime()) || joined > bsPeriodBounds(context.currentPeriod).end) {
        add("joinedDate", "Joined date cannot be in the future.");
      }
    }

    // The rate card is the only rent — a typed or uploaded one is never used.
    const rent = row.rentOverride ?? room?.monthlyRent ?? null;

    if (room && rent === null) {
      add("monthlyRent", `${roomTypeLabel(room.roomType)} has no rent in the rate card. Set it in Fee schedule first.`);
    }

    let bills: BillPreview | null = null;

    if (rent !== null && paidMonth && !problems.some((problem) => problem.field === "paidTill")) {
      const moveInDate = moveInDateFor(row);
      const months = unpaidMonths(paidMonth, context.currentPeriod)
        .map((period) => ({
          amount: computeInvoiceAmount(rent, moveInDate, null, period).amount,
          label: monthLabel(period),
          period,
        }))
        .filter((month) => month.amount > 0);

      const first = months[0];

      if (row.partPaid > 0 && !first) {
        add("partPaid", "Nothing is due, so nothing can be part paid.");
      } else if (first && row.partPaid >= first.amount) {
        add(
          "partPaid",
          `Part paid must be less than ${first.label} rent (Rs ${first.amount}). If it is all paid, choose one month fewer.`,
        );
      }

      bills = {
        months,
        oldDues: row.oldDues,
        partPaid: row.partPaid,
        total: months.reduce((sum, month) => sum + month.amount, 0) + row.oldDues - row.partPaid,
      };
    }

    return { added: false, bills, id: row.id, problems, rent };
  });

  for (const summary of summaries.values()) {
    if (summary.inList > summary.freeBeds) {
      listProblems.push(
        `${roomTypeLabel(summary.roomType)} has ${summary.freeBeds} free ${summary.freeBeds === 1 ? "bed" : "beds"} but ${summary.inList} residents in this list. Change the beds in Rooms first.`,
      );
    }
  }

  const toAdd = checked.filter((row) => !row.added).length;
  const withProblems = checked.filter((row) => row.problems.length > 0).length;

  return {
    listProblems,
    ready: toAdd > 0 && withProblems === 0 && listProblems.length === 0,
    roomTypes: [...summaries.values()].filter((summary) => summary.inList > 0),
    rows: checked,
    toAdd,
    withProblems,
  };
}
