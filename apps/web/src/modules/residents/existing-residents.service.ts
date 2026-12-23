import { assertPlanRoom } from "@/modules/billing/plan-limits";
import { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { afterResponse } from "@/lib/after-response";
import { logger } from "@/lib/logger";
import { phoneKey, phoneVariants } from "@/lib/phone-key";
import { bsPeriodBounds, hostelPeriodOf } from "@/lib/hostel-day";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { runBillingCycle } from "@/modules/finance/billing.service";
import { normalizeBedType } from "@/lib/finance/bed-type";
import { allocateReferenceCode } from "@/modules/finance/reference-sequence.service";
import {
  claimBedForRoomType,
  releaseBedForRoomType,
} from "@/modules/hostels/hostel-capacity.service";
import {
  type CheckContext,
  type CheckResult,
  checkExistingResidents,
  type ListRow,
  monthLabel,
  moveInDateFor,
  type NumberedRoom,
  roomOfRow,
  type RoomTypeContext,
  sameRoomType,
  splitFullName,
  unpaidMonths,
} from "@/modules/residents/existing-residents-check";
import { defaultJoinedDate } from "@/lib/residents/existing-residents-cells";
import {
  buildExistingResidentsTemplate,
  readExistingResidentsFile,
} from "@/modules/residents/existing-residents-file";
import { notifyExistingResidentsAdded } from "@/modules/residents/existing-resident-notify";
import type {
  ExistingResidentRowInput,
  ExistingResidentSheetRowInput,
} from "@/modules/residents/existing-residents.validation";
import {
  claimAdmissionDocuments,
  claimApplicantPhoto,
  saveResidentDocuments,
} from "@/modules/residents/applicant-photo";
import { openDetails, sealDetails } from "@/modules/residents/resident-details";
import { detailsContacts } from "@/lib/residents/resident-details-form";
import { getRoomLayout } from "@/modules/hostels/hostel-rooms.service";
import { getIntakeQuote } from "@/modules/residents/resident-intake.service";
import { type FormTerms, joiningForExisting, paidThroughTerms } from "@/modules/residents/form-terms";
import { fromBs } from "@hostel/shared/calendar/bs";
import {
  auditResidentAction,
  findAccountForIntake,
  linkResidentAccount,
  removeDemoResident,
  type ResidentRecord,
} from "@/modules/residents/resident.service";
import {
  DEMO_RESIDENT_EMAIL,
  findLiveResidency,
  isDemoResidentEmail,
  liveResidencyMessage,
} from "@/modules/residents/live-residency";
import { EmergencyContactModel } from "@hostel/db/models/EmergencyContact";
import { ExistingResidentListModel } from "@hostel/db/models/ExistingResidentList";
import { GuardianModel } from "@hostel/db/models/Guardian";
import { HostelModel } from "@hostel/db/models/Hostel";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { ResidentModel } from "@hostel/db/models/Resident";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import type { AddResult, ExistingResidentsView } from "@/lib/residents/existing-residents.types";
export type { AddResult, ExistingResidentsView } from "@/lib/residents/existing-residents.types";

/**
 * Residents who were already living in a hostel when it joined
 * (docs/EXISTING_RESIDENTS.md, item 5).
 *
 * ## Why this is not `createResident` in a loop
 *
 * `createResident` is for somebody moving in today. After it saves the row it
 * raises the admission fee and deposit, bills the move-in month, applies a
 * referral and sends a welcome bill — all four wrong for somebody who moved in
 * last year and paid for all of it at the counter. This path shares the parts
 * that are about *the person* (the same duplicate rules, the same bed count, the
 * same account link) and none of the parts that are about *joining*.
 *
 * ## Who is told
 *
 * Every resident added hears once, by email and in the app when they have it:
 * paid till which month, or each month due and the old dues with their codes
 * (`existing-resident-notify.ts`). The staff get one summary.
 *
 * ## What gets billed
 *
 * Only what is still owed today: every month after "Rent paid till" up to this
 * month, through the normal billing run so the amounts and reference codes are
 * the same as any other month's, and one "Old dues" bill for anything else. The
 * months on or before "Rent paid till" are skipped by the billing run itself
 * (`Resident.paidTill`), so the monthly cron can never bill them later either.
 *
 * ## Safe to press twice, safe to retry
 *
 * A lock on the list stops two presses from adding the same people. Each row
 * records the resident it became the moment it is created, so a run that dies
 * half-way is finished by pressing again: added rows are skipped, the billing run
 * is idempotent by its own unique index, and an Old dues bill is looked for
 * before one is raised.
 */

export class ExistingResidentsError extends Error {
  constructor(
    message: string,
    public errorCode = "EXISTING_RESIDENTS_ERROR",
    public status = 400,
    public details?: unknown,
  ) {
    super(message);
  }
}

/**
 * A run older than this is taken to have died with its function. Longer than the
 * add route's `maxDuration` (300 s), so a slow run is never mistaken for a dead one.
 */
const LOCK_STALE_MS = 6 * 60 * 1000;

export const OLD_DUES_LINE = `Old dues (before ${PLATFORM_NAME})`;
export const PART_PAID_LINE = `Already paid at the hostel (before ${PLATFORM_NAME})`;

type StoredRow = {
  _id: Types.ObjectId;
  admissionDue?: number;
  depositDue?: number;
  depositPaid?: number;
  detailsData?: string | null;
  email?: string;
  fullName?: string;
  idDocumentAssetId?: Types.ObjectId | null;
  joinedDate?: Date | null;
  monthlyRent?: number | null;
  oldDues?: number;
  paidTill?: string | null;
  partPaid?: number;
  phone?: string;
  photoAssetId?: Types.ObjectId | null;
  residentId?: Types.ObjectId | null;
  residentType?: ListRow["residentType"];
  roomNumber?: string;
  roomType?: string;
};

type StoredList = {
  _id: Types.ObjectId;
  addedAt?: Date | null;
  addingSince?: Date | null;
  result?: {
    added?: number;
    billsRaised?: number;
    problems?: { message: string; name: string }[];
  };
  rows: StoredRow[];
  status: "ADDED" | "OPEN";
  updatedAt?: Date;
};



function toListRow(row: StoredRow): ListRow {
  const details = openDetails(row.detailsData);

  return {
    depositPaid: row.depositPaid ?? 0,
    email: row.email ?? "",
    fullName: row.fullName ?? "",
    id: row._id.toString(),
    joinedDate: row.joinedDate ? new Date(row.joinedDate).toISOString() : null,
    monthlyRent: row.monthlyRent ?? null,
    oldDues: row.oldDues ?? 0,
    paidTill: row.paidTill ?? null,
    partPaid: row.partPaid ?? 0,
    phone: row.phone ?? "",
    residentId: row.residentId ? row.residentId.toString() : null,
    roomNumber: row.roomNumber ?? "",
    roomType: row.roomType ?? "",
    // Only when filled in: most lines have none of it.
    ...(row.admissionDue ? { admissionDue: row.admissionDue } : {}),
    ...(row.depositDue ? { depositDue: row.depositDue } : {}),
    ...(details ? { details } : {}),
    ...(row.idDocumentAssetId ? { idDocument: true } : {}),
    ...(row.photoAssetId ? { photo: true } : {}),
    ...(row.residentType ? { residentType: row.residentType } : {}),
  };
}

/**
 * The numbered rooms each line goes into, when Floor & room is on and the
 * hostel has rooms (docs/FIELD_FIXES_2026_10.md §3). Null otherwise: room types
 * only, as before.
 */
export async function numberedRoomsFor(hostelId: Types.ObjectId): Promise<NumberedRoom[] | null> {
  const layout = await getRoomLayout(hostelId);

  // A room used as an office or kitchen is never offered or accepted for a resident.
  const rooms = layout.rooms.filter((room) => !room.usedAs);

  return layout.tracking && rooms.length
    ? rooms.map(({ beds, floor, free, id, number, roomType }) => ({ beds, floor, free, id, number, roomType }))
    : null;
}

async function loadHostel(hostelId: Types.ObjectId) {
  const hostel = await HostelModel.findOne({ _id: hostelId, isDeleted: { $ne: true } })
    .select("name slug roomConfigurations")
    .lean<{
      _id: Types.ObjectId;
      name?: string;
      roomConfigurations?: { roomType: string; vacantBeds?: number }[];
      slug?: string;
    } | null>();

  if (!hostel) {
    throw new ExistingResidentsError("Hostel was not found.", "HOSTEL_NOT_FOUND", 404);
  }

  return hostel;
}

export async function roomTypesFor(
  hostelId: Types.ObjectId,
  configurations: { roomType: string; vacantBeds?: number }[],
): Promise<RoomTypeContext[]> {
  // The intake's own quote, so "the normal rent" here is exactly what the
  // billing run will charge: the rate card first, the room list's rent after.
  return Promise.all(
    configurations
      .filter((config) => config.roomType?.trim())
      .map(async (config) => {
        const quote = await getIntakeQuote(hostelId, { roomType: config.roomType });

        return {
          monthlyRent: quote.monthlyRent,
          roomType: config.roomType,
          vacantBeds: config.vacantBeds ?? 0,
        };
      }),
  );
}

export async function contextFor(
  hostelId: Types.ObjectId,
  rows: ListRow[],
  roomTypes: RoomTypeContext[],
  /** Pass to make every line need a numbered room; leave out where staff pick it later. */
  numberedRooms?: NumberedRoom[] | null,
): Promise<CheckContext> {
  const pending = rows.filter((row) => !row.residentId);
  const phones = [...new Set(pending.flatMap((row) => (row.phone ? phoneVariants(row.phone) : [])))];
  const emails = [
    ...new Set(pending.map((row) => row.email.trim().toLowerCase()).filter(Boolean)),
  ];

  // The demo resident's old rows never count: adding it moves it
  // (`removeDemoResident`), wherever it was and whatever its status.
  const [own, elsewhere] = await Promise.all([
    phones.length || emails.length
      ? ResidentModel.find({
          hostelId,
          email: { $ne: DEMO_RESIDENT_EMAIL },
          isDeleted: { $ne: true },
          // Somebody who moved out and came back does not collide with their old row.
          status: { $ne: "MOVED_OUT" },
          $or: [
            ...(phones.length ? [{ phone: { $in: phones } }] : []),
            ...(emails.length ? [{ email: { $in: emails } }] : []),
          ],
        })
          .select("email firstName lastName phone")
          .lean<{ email?: string; firstName?: string; lastName?: string; phone?: string }[]>()
      : Promise.resolve([]),
    emails.length
      ? ResidentModel.find({
          email: { $in: emails, $ne: DEMO_RESIDENT_EMAIL },
          hostelId: { $ne: hostelId },
          isDeleted: { $ne: true },
          status: { $in: ["ACTIVE", "PENDING", "SUSPENDED"] },
        })
          .select("email hostelId")
          .lean<{ email?: string; hostelId: Types.ObjectId }[]>()
      : Promise.resolve([]),
  ]);

  const takenPhones = new Map<string, string>();
  const takenEmails = new Map<string, string>();

  for (const resident of own) {
    const name = `${resident.firstName ?? ""} ${resident.lastName ?? ""}`.trim() || "A resident";

    if (resident.phone) takenPhones.set(phoneKey(resident.phone), name);
    if (resident.email) takenEmails.set(resident.email.toLowerCase(), name);
  }

  const hostelNames = new Map<string, string>();

  if (elsewhere.length) {
    const hostels = await HostelModel.find({
      _id: { $in: [...new Set(elsewhere.map((row) => row.hostelId.toString()))] },
    })
      .select("name")
      .lean<{ _id: Types.ObjectId; name?: string }[]>();

    for (const hostel of hostels) {
      hostelNames.set(hostel._id.toString(), hostel.name?.trim() || "another hostel");
    }
  }

  return {
    currentPeriod: hostelPeriodOf(new Date()),
    livingElsewhere: new Map(
      elsewhere
        .filter((row) => row.email)
        .map((row) => [
          row.email!.toLowerCase(),
          hostelNames.get(row.hostelId.toString()) ?? "another hostel",
        ]),
    ),
    numberedRooms,
    roomTypes,
    takenEmails,
    takenPhones,
  };
}

async function findOpenList(hostelId: Types.ObjectId) {
  const list = await ExistingResidentListModel.findOne({ hostelId, status: "OPEN" }).lean<StoredList | null>();
  const ids = list?.rows.flatMap((row) => (row.residentId ? [row.residentId] : [])) ?? [];

  if (!list || ids.length === 0) return list;

  // A line whose resident was deleted after it was added leaves the sheet.
  const live = new Set(
    (await ResidentModel.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).select("_id").lean()).map((r) => String(r._id)),
  );
  const gone = ids.filter((id) => !live.has(String(id)));

  if (gone.length === 0) return list;
  await ExistingResidentListModel.updateOne({ _id: list._id }, { $pull: { rows: { residentId: { $in: gone } } } });
  return { ...list, rows: list.rows.filter((row) => !row.residentId || live.has(String(row.residentId))) };
}

export async function getExistingResidents(
  hostelId: Types.ObjectId,
): Promise<ExistingResidentsView> {
  await connectToDatabase();

  const hostel = await loadHostel(hostelId);
  const [list, latest, roomTypes, numberedRooms] = await Promise.all([
    findOpenList(hostelId),
    ExistingResidentListModel.findOne({ addedAt: { $ne: null }, hostelId })
      .sort({ addedAt: -1 })
      .select("addedAt result")
      .lean<StoredList | null>(),
    roomTypesFor(hostelId, hostel.roomConfigurations ?? []),
    numberedRoomsFor(hostelId),
  ]);

  const rows = (list?.rows ?? []).map(toListRow);
  const period = hostelPeriodOf(new Date());

  return {
    check: list
      ? checkExistingResidents(rows, await contextFor(hostelId, rows, roomTypes, numberedRooms))
      : null,
    currentMonth: { label: monthLabel(period), period },
    hostel: { id: hostelId.toString(), name: hostel.name ?? "" },
    lastAdded: latest?.addedAt
      ? {
          addedAt: new Date(latest.addedAt).toISOString(),
          added: latest.result?.added ?? 0,
          billsRaised: latest.result?.billsRaised ?? 0,
          problems: latest.result?.problems ?? [],
        }
      : null,
    list: list
      ? {
          id: list._id.toString(),
          rows,
          updatedAt: list.updatedAt ? new Date(list.updatedAt).toISOString() : null,
        }
      : null,
    numberedRooms,
    roomTypes: roomTypes.map((room) => ({
      freeBeds: room.vacantBeds,
      monthlyRent: room.monthlyRent,
      roomType: room.roomType,
    })),
  };
}

function storedFromInput(row: ExistingResidentRowInput) {
  return {
    ...(row.id ? { _id: new Types.ObjectId(row.id) } : {}),
    admissionDue: row.admissionDue,
    depositDue: row.depositDue,
    depositPaid: row.depositPaid,
    email: row.email.toLowerCase(),
    fullName: row.fullName.replace(/\s+/g, " "),
    joinedDate:
      row.joinedDate ?? (row.paidTill ? defaultJoinedDate(row.paidTill, hostelPeriodOf(new Date())) : null),
    // Rent is the rate card's, read when the list is checked — never stored per line.
    monthlyRent: null,
    oldDues: row.oldDues,
    paidTill: row.paidTill,
    partPaid: row.partPaid,
    phone: row.phone,
    residentId: null,
    roomNumber: row.roomNumber,
    roomType: row.roomType,
  };
}

/** A line's admission form, photo and ID once its uploads are claimed; a key left out keeps what is stored. */
type SheetExtras = Partial<Pick<StoredRow, "detailsData" | "idDocumentAssetId" | "photoAssetId" | "residentType">>;

/** Claims every new upload before a line is written, so a refused file refuses the save whole. */
async function sheetExtras(hostelId: Types.ObjectId, row: ExistingResidentSheetRowInput): Promise<SheetExtras> {
  const { details, idDocument, photo, residentType } = row;

  return {
    ...(details === undefined ? {} : { detailsData: sealDetails(details) }),
    ...(idDocument === undefined
      ? {}
      : {
          idDocumentAssetId: idDocument
            ? (await claimAdmissionDocuments([{ ...idDocument, kind: "APPLICANT_ID" }], hostelId))[0]!.fileAssetId
            : null,
        }),
    ...(photo === undefined ? {} : { photoAssetId: photo ? await claimApplicantPhoto(photo, hostelId) : null }),
    ...(residentType ? { residentType } : {}),
  };
}

function keptExtras(row: StoredRow | undefined): SheetExtras {
  return {
    ...(row?.detailsData ? { detailsData: row.detailsData } : {}),
    ...(row?.idDocumentAssetId ? { idDocumentAssetId: row.idDocumentAssetId } : {}),
    ...(row?.photoAssetId ? { photoAssetId: row.photoAssetId } : {}),
    ...(row?.residentType ? { residentType: row.residentType } : {}),
  };
}

function assertNotAdding(list: StoredList | null) {
  if (list?.addingSince && Date.now() - new Date(list.addingSince).getTime() < LOCK_STALE_MS) {
    throw new ExistingResidentsError(
      "This list is being added right now. Wait a moment and open it again.",
      "EXISTING_RESIDENTS_BUSY",
      409,
    );
  }
}

async function writeRows(
  hostelId: Types.ObjectId,
  principal: ApiPrincipal,
  build: (current: StoredRow[]) => object[],
) {
  await connectToDatabase();
  await loadHostel(hostelId);

  // Built again from the newer rows when somebody else saved in between.
  for (let tries = 0; tries < 3; tries += 1) {
    if (await writeRowsOnce(hostelId, principal, build)) return;
  }

  throw new ExistingResidentsError(
    "Somebody else changed this list just now. Open it again.",
    "EXISTING_RESIDENTS_BUSY",
    409,
  );
}

/** False when the list moved under this save and nothing was written. */
async function writeRowsOnce(
  hostelId: Types.ObjectId,
  principal: ApiPrincipal,
  build: (current: StoredRow[]) => object[],
): Promise<boolean> {
  const list = await findOpenList(hostelId);

  assertNotAdding(list);

  const next = build(list?.rows ?? []);

  if (next.length > 500) {
    throw new ExistingResidentsError(
      "A list can hold 500 residents. Add these first, then start a new list.",
      "EXISTING_RESIDENTS_TOO_MANY",
      422,
    );
  }

  if (list) {
    // Only over the rows this save was built on: a colleague's save, or an "Add all"
    // that began meanwhile, was overwritten and lost which rows were in (MV-7).
    const saved = await ExistingResidentListModel.updateOne(
      { _id: list._id, addingSince: list.addingSince ?? null, status: "OPEN", updatedAt: list.updatedAt },
      { $set: { rows: next, updatedBy: principal.userId } },
      { runValidators: true },
    );

    return saved.matchedCount > 0;
  } else {
    try {
      await ExistingResidentListModel.create({
        createdBy: principal.userId,
        hostelId,
        rows: next,
        status: "OPEN",
        updatedBy: principal.userId,
      });
    } catch (error) {
      // Two devices starting a list at the same moment: the second one's rows
      // go onto the list the first one made.
      if ((error as { code?: number }).code !== 11000) throw error;

      await ExistingResidentListModel.updateOne(
        { hostelId, status: "OPEN" },
        { $push: { rows: { $each: next } }, $set: { updatedBy: principal.userId } },
      );
    }

    return true;
  }
}

/**
 * Replaces the list with what the screen holds.
 *
 * Rows that are already residents are not the screen's to change: they are kept
 * exactly as stored, whatever was sent for them, and cannot be removed here.
 */
export async function saveExistingResidentRows(
  hostelId: Types.ObjectId,
  rows: ExistingResidentSheetRowInput[],
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const extras = await Promise.all(rows.map((row) => sheetExtras(hostelId, row)));

  await writeRows(hostelId, principal, (current) => {
    const stored = new Map(current.map((row) => [row._id.toString(), row]));
    const added = new Map([...stored].filter(([, row]) => row.residentId));
    const sent = rows.map((row, index) =>
      row.id && added.has(row.id)
        ? added.get(row.id)!
        : { ...storedFromInput(row), ...keptExtras(stored.get(row.id ?? "")), ...extras[index] },
    );
    const sentIds = new Set(rows.map((row) => row.id).filter(Boolean));

    return [...sent, ...[...added.values()].filter((row) => !sentIds.has(row._id.toString()))];
  });

  return getExistingResidents(hostelId);
}

/**
 * The check on its own, for lines still being typed: nothing is saved. One
 * answer per line, in the order sent. A line already added answers as stored.
 */
export async function checkExistingResidentRows(
  hostelId: Types.ObjectId,
  input: ExistingResidentSheetRowInput[],
): Promise<CheckResult> {
  await connectToDatabase();

  const hostel = await loadHostel(hostelId);
  const [list, roomTypes, numberedRooms] = await Promise.all([
    findOpenList(hostelId),
    roomTypesFor(hostelId, hostel.roomConfigurations ?? []),
    numberedRoomsFor(hostelId),
  ]);
  const added = new Map((list?.rows ?? []).filter((row) => row.residentId).map((row) => [row._id.toString(), row]));
  const rows = input.map((row) =>
    toListRow(added.get(row.id ?? "") ?? { _id: new Types.ObjectId(), ...storedFromInput(row) }),
  );

  return checkExistingResidents(rows, await contextFor(hostelId, rows, roomTypes, numberedRooms));
}

export async function addExistingResidentsFile(
  hostelId: Types.ObjectId,
  contentBase64: string,
  principal: ApiPrincipal,
) {
  const { notes, rows } = readExistingResidentsFile(
    Buffer.from(contentBase64, "base64"),
    hostelPeriodOf(new Date()),
  );

  await writeRows(hostelId, principal, (current) => [
    ...current,
    ...rows.map(({ details, residentType, ...row }) => ({
      ...storedFromInput({ ...row, id: undefined, partPaid: 0 }),
      ...(details ? { detailsData: sealDetails(details) } : {}),
      ...(residentType ? { residentType } : {}),
    })),
  ]);

  return { notes, read: rows.length, view: await getExistingResidents(hostelId) };
}

/** Removes the rows not yet added. Rows already added stay as the list's record. */
export async function clearExistingResidents(hostelId: Types.ObjectId) {
  await connectToDatabase();

  const list = await findOpenList(hostelId);

  assertNotAdding(list);

  if (list) {
    const added = list.rows.filter((row) => row.residentId);

    if (added.length === 0) {
      await ExistingResidentListModel.deleteOne({ _id: list._id, status: "OPEN" });
    } else {
      await ExistingResidentListModel.updateOne(
        { _id: list._id, status: "OPEN" },
        { $set: { rows: added, status: "ADDED" } },
      );
    }
  }

  return getExistingResidents(hostelId);
}

export async function existingResidentsTemplate(hostelId: Types.ObjectId) {
  await connectToDatabase();

  const hostel = await loadHostel(hostelId);
  const [roomTypes, numberedRooms] = await Promise.all([
    roomTypesFor(hostelId, hostel.roomConfigurations ?? []),
    numberedRoomsFor(hostelId),
  ]);

  return {
    body: buildExistingResidentsTemplate({
      currentMonth: monthLabel(hostelPeriodOf(new Date())),
      hostelName: hostel.name ?? "your hostel",
      roomNumbers: numberedRooms?.map((room) => room.number) ?? null,
      roomTypes,
    }),
    fileName: `${hostel.slug || "hostel"}-existing-residents.xlsx`,
  };
}

async function nonFatal(label: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    logger.error(`Existing residents: ${label} failed; the resident is added.`, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function isDuplicateKey(error: unknown) {
  return (error as { code?: number })?.code === 11000;
}

export async function addExistingResidents(
  hostelId: Types.ObjectId,
  principal: ApiPrincipal,
  /** Add just this row (the scan desk's one person); the rest of the list is left alone. */
  onlyRowId?: string,
  /** With `onlyRowId`: the staff's Check-screen money for that one person. */
  terms?: FormTerms | null,
): Promise<{ result: AddResult; view: ExistingResidentsView }> {
  await connectToDatabase();

  const hostel = await loadHostel(hostelId);
  const now = new Date();

  const list = await ExistingResidentListModel.findOneAndUpdate(
    {
      hostelId,
      status: "OPEN",
      $or: [
        { addingSince: null },
        { addingSince: { $lt: new Date(now.getTime() - LOCK_STALE_MS) } },
      ],
    },
    { $set: { addingSince: now } },
    { new: true },
  ).lean<StoredList | null>();

  if (!list) {
    assertNotAdding(await findOpenList(hostelId));

    throw new ExistingResidentsError(
      "There is no list to add. Upload a file or add residents one by one first.",
      "EXISTING_RESIDENTS_EMPTY",
      404,
    );
  }

  const result: AddResult = { added: 0, billsRaised: 0, problems: [] };
  const billFromByRow = new Map<string, Date>();

  try {
    const rows = list.rows
      .map(toListRow)
      .filter((row) => !onlyRowId || row.id === onlyRowId)
      .map((row) => (onlyRowId && terms?.rentOverride != null ? { ...row, rentOverride: terms.rentOverride } : row))
      .map((row) => {
        // The sheet's "Paid to day" rides on the month (`2083-09-10`): read it as the
        // check screen does — the month paid in full, and the first day still owed.
        if (!row.paidTill || row.paidTill.length <= 7) return row;
        const [year, month, day] = row.paidTill.split("-").map(Number);
        const fallback = { ...row, paidTill: row.paidTill.slice(0, 7) };
        try {
          const { billFrom, paidTill } = paidThroughTerms(fromBs({ day, month, year }));
          if (billFrom) billFromByRow.set(row.id, billFrom);
          return { ...row, paidTill };
        } catch {
          return fallback;
        }
      });
    const [roomTypes, numberedRooms] = await Promise.all([
      roomTypesFor(hostelId, hostel.roomConfigurations ?? []),
      numberedRoomsFor(hostelId),
    ]);
    const check = checkExistingResidents(rows, await contextFor(hostelId, rows, roomTypes, numberedRooms));

    if (check.toAdd > 0 && !check.ready) {
      throw new ExistingResidentsError(
        "Fix the problems in the list first.",
        "EXISTING_RESIDENTS_NOT_READY",
        422,
        { check },
      );
    }

    if (check.toAdd > 0) await assertPlanRoom(hostelId, "residents", check.toAdd);

    const stored = new Map(list.rows.map((row) => [row._id.toString(), row]));
    const residentIds = new Map<string, Types.ObjectId>();
    const addedNow: { rent: number | null; residentId: Types.ObjectId }[] = [];

    for (const row of rows) {
      if (row.residentId) {
        residentIds.set(row.id, new Types.ObjectId(row.residentId));
        continue;
      }

      const checked = check.rows.find((candidate) => candidate.id === row.id)!;
      // A room number alone is enough: its type is the room's (the check agreed).
      const placed = roomOfRow(row, numberedRooms);
      const room = roomTypes.find((candidate) => sameRoomType(candidate.roomType, placed.roomType))!;
      const name = splitFullName(row.fullName)!;
      const line = stored.get(row.id)!;

      try {
        await claimBedForRoomType(hostelId, room.roomType);
      } catch (error) {
        result.problems.push({
          message: error instanceof Error ? error.message : "No free bed.",
          name: row.fullName,
        });
        continue;
      }

      let resident: { _id: Types.ObjectId };

      try {
        if (isDemoResidentEmail(row.email)) await removeDemoResident(principal);

        resident = (await ResidentModel.create({
          admissionFee: null,
          bedType: normalizeBedType(room.roomType),
          createdBy: principal.userId,
          // The whole deposit agreed: what is still due is billed below.
          depositAmount: row.depositPaid + (row.depositDue ?? 0),
          ...(line.detailsData ? { detailsData: line.detailsData } : {}),
          email: row.email.trim().toLowerCase() || undefined,
          existingListId: list._id,
          firstName: name.firstName,
          hostelId,
          isDeleted: false,
          lastName: name.lastName,
          ...(onlyRowId && terms?.rentOverride != null
            ? {
                feeOverrideReason: terms.feeReason ?? "",
                feeOverrideSetAt: new Date(),
                feeOverrideSetBy: principal.userId,
                monthlyFee: terms.rentOverride,
              }
            : { monthlyFee: null }),
          ...(onlyRowId && terms?.billFrom
            ? { billFrom: terms.billFrom }
            : billFromByRow.has(row.id)
              ? { billFrom: billFromByRow.get(row.id) }
              : {}),
          moveInDate: moveInDateFor(row),
          paidTill: row.paidTill,
          phone: row.phone,
          ...(line.photoAssetId ? { photoAssetId: line.photoAssetId } : {}),
          ...(line.residentType ? { residentType: line.residentType } : {}),
          ...(placed.room
            ? { floor: placed.room.floor, roomId: new Types.ObjectId(placed.room.id), roomNumber: placed.room.number }
            : {}),
          roomType: room.roomType,
          status: "ACTIVE",
          updatedBy: principal.userId,
        })) as unknown as { _id: Types.ObjectId };
      } catch (error) {
        await releaseBedForRoomType(hostelId, room.roomType);

        result.problems.push({
          message: isDuplicateKey(error)
            ? "Phone or email is already used in this hostel."
            : error instanceof Error
              ? error.message
              : "Could not be added.",
          name: row.fullName,
        });
        continue;
      }

      // Recorded before anything else, so a retry never adds this person twice.
      await ExistingResidentListModel.updateOne(
        { _id: list._id, "rows._id": new Types.ObjectId(row.id) },
        { $set: { "rows.$.residentId": resident._id } },
      );

      residentIds.set(row.id, resident._id);
      addedNow.push({ rent: checked.rent, residentId: resident._id });
      result.added += 1;

      if (onlyRowId && terms?.rentOverride != null) {
        await nonFatal("audit", () =>
          auditFinanceAction(principal, {
            action: "RESIDENT_MONTHLY_FEE_SET",
            amountAfter: terms.rentOverride!,
            amountBefore: room.monthlyRent ?? 0,
            entityId: resident._id,
            entityType: "Resident",
            hostelId,
            reason: terms.feeReason,
            source: "RESIDENT_INTAKE",
          }),
        );
      }

      await nonFatal("audit", () =>
        auditResidentAction(principal, hostelId, resident._id, "RESIDENT_CREATED", {
          existingListId: list._id.toString(),
          roomType: room.roomType,
          source: "EXISTING_RESIDENTS",
        }),
      );

      if (line.idDocumentAssetId) {
        await nonFatal("ID document", () =>
          saveResidentDocuments(
            resident._id,
            hostelId,
            [{ fileAssetId: line.idDocumentAssetId!, kind: "APPLICANT_ID" }],
            principal.userId,
          ),
        );
      }

      const contacts = detailsContacts(row.details);

      if (contacts.guardians.length || contacts.emergencyContact) {
        const owner = { hostelId, residentId: resident._id };

        await nonFatal("contacts", () =>
          Promise.all([
            GuardianModel.insertMany(contacts.guardians.map((guardian) => ({ ...guardian, ...owner }))),
            contacts.emergencyContact
              ? EmergencyContactModel.create({ ...contacts.emergencyContact, ...owner })
              : undefined,
          ]),
        );
      }

      /*
       * No account is linked here, even when one exists with this email. The
       * email came from a spreadsheet; the person confirms it is them the next
       * time they sign in (`residency-invite.service.ts`).
       */
    }

    const currentPeriod = hostelPeriodOf(new Date());
    const { lastDay: dueDate } = bsPeriodBounds(currentPeriod);
    const addedRows = rows.filter((row) => residentIds.has(row.id));

    /*
     * Unpaid months, oldest first, each through the normal billing run so the
     * bill is exactly what any other month's would be. All due at the end of this
     * month rather than at the end of their own: a bill for Shrawan raised in
     * Aswin and already "overdue" the moment it exists would start the reminder
     * ladder at its angriest step.
     */
    const periods = [
      ...new Set(
        addedRows.flatMap((row) => (row.paidTill ? unpaidMonths(row.paidTill, currentPeriod) : [])),
      ),
    ].sort();

    for (const period of periods) {
      const ids = addedRows
        .filter((row) => row.paidTill && row.paidTill < period)
        .map((row) => residentIds.get(row.id)!);

      try {
        const run = await runBillingCycle({ dueDate, hostelId, period, residentIds: ids }, principal);

        result.billsRaised += run.billed.length;

        for (const failure of run.failures) {
          const row = addedRows.find(
            (candidate) => residentIds.get(candidate.id)?.toString() === failure.residentId,
          );

          result.problems.push({
            message: `${monthLabel(period)} rent was not billed: ${failure.message}`,
            name: row?.fullName ?? "A resident",
          });
        }
      } catch (error) {
        result.problems.push({
          message: `${monthLabel(period)} rent was not billed: ${
            error instanceof Error ? error.message : "billing failed"
          }`,
          name: `${ids.length} ${ids.length === 1 ? "resident" : "residents"}`,
        });
      }
    }

    const prefix = (
      await HostelModel.findById(hostelId)
        .select("referencePrefix")
        .lean<{ referencePrefix?: string } | null>()
    )?.referencePrefix;

    for (const row of addedRows.filter((candidate) => candidate.oldDues > 0)) {
      const residentId = residentIds.get(row.id)!;

      try {
        const existing = await InvoiceModel.exists({
          hostelId,
          kind: "ADJUSTMENT",
          "lines.description": OLD_DUES_LINE,
          residentId,
          status: { $ne: "VOID" },
        });

        if (existing) continue;

        await InvoiceModel.create({
          createdBy: principal.userId,
          dueDate,
          hostelId,
          kind: "ADJUSTMENT",
          lines: [{ amount: row.oldDues, basis: "MANUAL", description: OLD_DUES_LINE }],
          // Belongs to no month — see `one-off invoices have no period`.
          period: null,
          referenceCode: await allocateReferenceCode(hostelId, prefix),
          residentId,
          status: "OPEN",
          totalAmount: row.oldDues,
        });

        result.billsRaised += 1;
      } catch (error) {
        result.problems.push({
          message: `Old dues were not billed: ${error instanceof Error ? error.message : "failed"}`,
          name: row.fullName,
        });
      }
    }

    /*
     * Part of the oldest month already paid at the counter: its own negative
     * line on that month's bill, the way a referral discount sits on a joining
     * bill. Looked for before it is written, so a retry never takes it off twice.
     */
    for (const row of addedRows.filter((candidate) => candidate.partPaid > 0)) {
      const residentId = residentIds.get(row.id)!;

      try {
        const oldest = await InvoiceModel.findOne({
          hostelId,
          kind: "MONTHLY_RENT",
          residentId,
          status: { $ne: "VOID" },
        })
          .sort({ period: 1 })
          .select("_id")
          .lean<{ _id: Types.ObjectId } | null>();

        if (!oldest) continue;

        await InvoiceModel.updateOne(
          {
            _id: oldest._id,
            "lines.description": { $ne: PART_PAID_LINE },
            status: "OPEN",
            totalAmount: { $gt: row.partPaid },
          },
          {
            $inc: { totalAmount: -row.partPaid },
            $push: { lines: { amount: -row.partPaid, basis: "CREDIT", description: PART_PAID_LINE } },
          },
        );
      } catch (error) {
        result.problems.push({
          message: `Part paid was not taken off: ${error instanceof Error ? error.message : "failed"}`,
          name: row.fullName,
        });
      }
    }

    /*
     * Deposit and admission fee still owed: one joining bill, as the Register
     * form makes for someone already living here. A one-row add with `terms`
     * bills its own (the routes call joiningForExisting), so it is left alone.
     */
    if (!terms) {
      for (const row of addedRows.filter((candidate) => (candidate.depositDue ?? 0) > 0 || (candidate.admissionDue ?? 0) > 0)) {
        const joining = await joiningForExisting(
          hostelId,
          residentIds.get(row.id)!.toString(),
          row.depositDue ?? 0,
          { admissionFee: row.admissionDue ?? 0, billDeposit: true },
          principal,
        ).catch((error: unknown) => ({ raised: false as const, reason: error instanceof Error ? error.message : "failed" }));

        if (joining.raised) result.billsRaised += 1;
        else result.problems.push({ message: `Deposit and admission were not billed: ${joining.reason}`, name: row.fullName });
      }
    }

    // The whole list, not `rows`: a one-row add must not close a list still holding others.
    const remaining = list.rows.filter(
      (row) => !row.residentId && !residentIds.has(row._id.toString()),
    ).length;

    await ExistingResidentListModel.updateOne(
      { _id: list._id },
      {
        $set: {
          addedAt: new Date(),
          addedBy: principal.userId,
          addingSince: null,
          result,
          status: remaining === 0 ? "ADDED" : "OPEN",
        },
      },
    );

    /*
     * Last, and after the response: each resident added in this press hears once
     * — paid till when, or what is due and by when — and the staff get one
     * summary. Residents added by an earlier press were told then.
     */
    afterResponse(() =>
      notifyExistingResidentsAdded({
        added: addedNow,
        billsRaised: result.billsRaised,
        hostelId,
        principal,
      }),
    );
  } catch (error) {
    await ExistingResidentListModel.updateOne({ _id: list._id }, { $set: { addingSince: null } });

    throw error;
  }

  return { result, view: await getExistingResidents(hostelId) };
}

/**
 * One person scanned at the desk who already lived here before the hostel
 * joined — the "Add as existing resident" switch on the intake's bed step.
 *
 * The same path as "Add all", run on a single row: the row goes onto the open
 * list, only that row is added, and a row that could not be added is taken back
 * off so the warden's own list is never left holding it. Unlike a spreadsheet
 * row, the card resolved an exact account, so it is linked on the spot.
 */
export async function addScannedExistingResident(
  hostelId: Types.ObjectId,
  row: ExistingResidentRowInput,
  userResidentId: string | undefined,
  principal: ApiPrincipal,
  terms?: FormTerms | null,
) {
  await connectToDatabase();

  const account = await findAccountForIntake(row.email || undefined, userResidentId);
  const residency = await findLiveResidency(
    { emails: [row.email, account.email], userIds: [account.userId] },
    hostelId,
  );

  if (residency) {
    throw new ExistingResidentsError(
      liveResidencyMessage(row.fullName, residency),
      residency.sameHostel ? "RESIDENT_ALREADY_HERE" : "RESIDENT_LIVES_ELSEWHERE",
      409,
    );
  }

  const rowId = new Types.ObjectId();

  await writeRows(hostelId, principal, (current) => [
    ...current,
    { ...storedFromInput({ ...row, id: undefined }), _id: rowId },
  ]);

  const takeBack = () =>
    ExistingResidentListModel.updateOne(
      { hostelId, status: "OPEN" },
      { $pull: { rows: { _id: rowId, residentId: null } } },
    );

  let result: AddResult;

  try {
    ({ result } = await addExistingResidents(hostelId, principal, rowId.toString(), terms));
  } catch (error) {
    await takeBack();

    const check = (error as ExistingResidentsError).details as { check?: CheckResult } | undefined;
    const reason = [
      ...(check?.check?.listProblems ?? []),
      ...(check?.check?.rows[0]?.problems.map((problem) => problem.message) ?? []),
    ][0];

    if (reason) throw new ExistingResidentsError(reason, "EXISTING_RESIDENT_NOT_READY", 422);

    throw error;
  }

  if (result.added === 0) {
    await takeBack();

    throw new ExistingResidentsError(
      result.problems[0]?.message ?? "They could not be added.",
      "EXISTING_RESIDENT_NOT_ADDED",
      409,
    );
  }

  const residentId = (
    await ExistingResidentListModel.findOne({ hostelId, "rows._id": rowId })
      .select({ "rows.$": 1 })
      .lean<{ rows: StoredRow[] } | null>()
  )?.rows[0]?.residentId;

  const resident = residentId
    ? await ResidentModel.findById(residentId).lean<ResidentRecord | null>()
    : null;

  if (resident) {
    // The "added" notice already tells them; no second welcome mail.
    await nonFatal("account link", () =>
      linkResidentAccount(resident, hostelId, principal, userResidentId, false, account),
    );
  }

  return { residentId: residentId?.toString() ?? null, result };
}
