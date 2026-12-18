import { addBsMonths, BS_MONTHS, formatBsPeriod, isBsPeriod, toBs } from "@hostel/shared/calendar/bs";

import {
  readBirthDate,
  readBloodGroup,
  readBsMonth,
  readChoice,
  readJoinedDate,
  readMonthsDue,
  readRupees,
  westernDigits,
} from "@/lib/residents/existing-residents-cells";
import type { ListRow, RowField } from "@/lib/residents/existing-residents.types";
import {
  answersFromDetails,
  detailsFromAnswers,
  FOOD_OPTIONS,
  GENDER_OPTIONS,
  RESIDENT_TYPES,
} from "@/lib/residents/resident-details-form";
import type { ResidentDetails } from "@/lib/residents/resident-details.validation";

/**
 * The browser sheet behind "Fill in sheet" (docs/EXISTING_RESIDENTS.md) — for the
 * warden whose Excel won't type. Every cell is text while it is being typed, the
 * way a spreadsheet holds it; reading the sheet back uses the same cell readers
 * as an uploaded file, so a pasted "10,000" or "२०८२-०४-१५" means what it means
 * in the file.
 */

export const SHEET_COLUMNS = [
  { key: "fullName", label: "Full name", required: true, width: 200 },
  { key: "phone", label: "Phone", required: true, width: 130 },
  { key: "roomType", label: "Room type", required: true, width: 200 },
  { key: "monthlyRent", label: "Monthly rent (Rs)", width: 140 },
  { key: "depositPaid", label: "Deposit paid (Rs)", width: 140 },
  // Still owed, like the Register form's "Put the deposit on the bill": one joining bill.
  { key: "depositDue", label: "Deposit due (Rs)", width: 140 },
  { key: "admissionDue", label: "Admission fee due (Rs)", width: 170 },
  { key: "paidTill", label: "Rent", required: true, width: 230 },
  // Blank = the whole month is paid. A day (e.g. 10) bills the 11th to month end.
  { key: "paidDay", label: "Paid to day", width: 110 },
  { key: "oldDues", label: "Old dues (Rs)", width: 120 },
  { key: "joinedDate", label: "Joined date (Nepali)", width: 160 },
  { key: "email", label: "Email (their login)", width: 230 },
  // Only shown when the hostel keeps floors and rooms, like the Excel file.
  { key: "roomNumber", label: "Room no.", required: true, width: 200 },
  // The two the Excel file cannot hold (`FILE_COLUMNS`), so a paste steps over them.
  { key: "photo", label: "Photo", width: 150 },
  { key: "idDocument", label: "ID document", width: 150 },
  // The admission form, in the Excel file's order (`EXISTING_RESIDENT_COLUMNS`).
  { key: "dateOfBirth", label: "Date of birth", width: 130 },
  { key: "gender", label: "Gender", width: 110 },
  { key: "residentType", label: "They are a", width: 180 },
  { key: "fatherName", label: "Father's name", width: 170 },
  { key: "fatherPhone", label: "Father's phone", width: 130 },
  { key: "fatherOccupation", label: "Father's work", width: 130 },
  { key: "motherName", label: "Mother's name", width: 170 },
  { key: "motherPhone", label: "Mother's phone", width: 130 },
  { key: "motherOccupation", label: "Mother's work", width: 130 },
  { key: "spouseName", label: "Spouse name", width: 170 },
  { key: "spousePhone", label: "Spouse phone", width: 130 },
  { key: "spouseOccupation", label: "Spouse work", width: 130 },
  { key: "localName", label: "Local guardian", width: 170 },
  { key: "localRelation", label: "Local guardian relation", width: 180 },
  { key: "localPhone", label: "Local guardian phone", width: 170 },
  { key: "localOccupation", label: "Local guardian work", width: 160 },
  { key: "localAddress", label: "Local guardian address", width: 190 },
  { key: "district", label: "District", width: 130 },
  { key: "municipality", label: "Municipality", width: 160 },
  { key: "wardNo", label: "Ward no.", width: 90 },
  { key: "tole", label: "Tole", width: 150 },
  { key: "citizenshipNo", label: "ID number", width: 150 },
  { key: "citizenshipIssuedOn", label: "ID issue date", width: 130 },
  { key: "citizenshipIssuedAt", label: "ID issue place", width: 140 },
  { key: "institution", label: "College", width: 190 },
  { key: "levelOfStudy", label: "Level of study", width: 130 },
  { key: "classTime", label: "Class time", width: 120 },
  { key: "stayDuration", label: "How long in the hostel", width: 180 },
  { key: "bloodGroup", label: "Blood group", width: 120 },
  { key: "food", label: "Food", width: 130 },
  { key: "medicalNotes", label: "Any disease", width: 180 },
] as const;

/** The admission form's columns, which the Excel file ends with too. */
export const FORM_COLUMNS = SHEET_COLUMNS.slice(SHEET_COLUMNS.findIndex(({ key }) => key === "dateOfBirth"));

export type SheetColumn = (typeof SHEET_COLUMNS)[number]["key"];

export type SheetRow = {
  /**
   * Text as typed. `paidTill` holds a month key (`2083-05`); `roomType` the room's
   * name; `photo` and `idDocument` a file's state (`FILE_KEPT`, `FILE_BUSY`, `fileCell`).
   */
  cells: Record<SheetColumn, string>;
  id?: string;
  key: string;
  residentId: string | null;
};

export type UploadedFile = { claimToken: string; fileAssetId: string };

/**
 * What the list API takes for one line. A file left out stays as the line has
 * it; `null` takes it off, and the resident adds their own.
 */
export type SheetOutRow = Omit<ListRow, "id" | "idDocument" | "photo" | "residentId"> & {
  id?: string;
  idDocument?: UploadedFile | null;
  photo?: UploadedFile | null;
};

export type CellError = { column: SheetColumn; key: string; message: string };

/** What the sheet fills in by itself: each room's rent from the rate card, and this month. */
export type SheetContext = {
  currentPeriod: string;
  /** Numbered rooms, when the hostel keeps floors and rooms: a room number sets the room type. */
  numberedRooms?: { number: string; roomType: string }[] | null;
  rooms: { monthlyRent: number | null; roomType: string }[];
};

/** Rupee columns that start at 0. */
const MONEY_COLUMNS: readonly SheetColumn[] = ["admissionDue", "depositDue", "depositPaid", "oldDues"];

/** Filled by the system, never typed or pasted into. */
export const AUTO_COLUMNS: readonly SheetColumn[] = ["monthlyRent"];

/** Holds an uploaded file. Empty means the resident adds it when they open the portal. */
export const FILE_COLUMNS: readonly SheetColumn[] = ["photo", "idDocument"];
/** The file is on the saved line already. */
export const FILE_KEPT = "kept";
export const FILE_BUSY = "busy";

export function fileCell(file: UploadedFile) {
  return `${file.fileAssetId}:${file.claimToken}`;
}

function fileFromCell(cell: string): UploadedFile | null | undefined {
  if (cell === FILE_KEPT) return undefined;

  const split = cell.indexOf(":");

  return split > 0 ? { claimToken: cell.slice(split + 1), fileAssetId: cell.slice(0, split) } : null;
}

/** The columns on screen: the room number only where the hostel keeps numbered rooms. */
export function sheetColumns(withRooms: boolean) {
  return SHEET_COLUMNS.filter((column) => column.key !== "roomNumber" || withRooms);
}

/** The longest text the server keeps in a form box (`residentDetailsSchema`). */
const MAX_TEXT: Partial<Record<SheetColumn, number>> = {
  citizenshipIssuedAt: 80,
  citizenshipIssuedOn: 20,
  citizenshipNo: 40,
  classTime: 60,
  district: 60,
  fatherName: 120,
  fatherOccupation: 80,
  institution: 160,
  levelOfStudy: 80,
  localAddress: 160,
  localName: 120,
  localOccupation: 80,
  localRelation: 60,
  medicalNotes: 500,
  motherName: 120,
  motherOccupation: 80,
  municipality: 80,
  spouseName: 120,
  spouseOccupation: 80,
  stayDuration: 60,
  tole: 160,
  wardNo: 10,
};

let keySeed = 0;

function newKey() {
  keySeed += 1;

  return `sheet-${keySeed}`;
}

/** The joined date written when none is: see `defaultJoinedDate`, which the server uses. */
function defaultJoinedText(paidTill: string, currentPeriod: string) {
  if (!isBsPeriod(paidTill)) return "";

  return `${paidTill < currentPeriod ? paidTill : currentPeriod}-01`;
}

/**
 * The boxes the sheet fills itself, after `before` became `cells`: the rent is
 * the room's, and a joined date nobody typed follows the rent choice — so
 * changing "Paid this month" to "2 months due" never leaves a joined date that
 * bills the older month short.
 */
export function autoFill(
  cells: SheetRow["cells"],
  before: SheetRow["cells"],
  context: SheetContext,
): SheetRow["cells"] {
  // A room number just typed decides the room type — the room is that type.
  const numbered =
    cells.roomNumber !== before.roomNumber
      ? context.numberedRooms?.find(
          (candidate) => candidate.number.toLowerCase() === cells.roomNumber.trim().toLowerCase(),
        )
      : undefined;
  const roomType = numbered?.roomType ?? cells.roomType;
  const room = context.rooms.find(
    (candidate) => candidate.roomType.trim().toLowerCase() === roomType.trim().toLowerCase(),
  );
  // Untouched by this change, and either empty or the date the sheet wrote itself.
  const joinedIsAuto =
    cells.joinedDate === before.joinedDate &&
    (!before.joinedDate.trim() || before.joinedDate === defaultJoinedText(before.paidTill, context.currentPeriod));

  return {
    ...cells,
    roomType,
    joinedDate: joinedIsAuto
      ? defaultJoinedText(cells.paidTill, context.currentPeriod) || cells.joinedDate
      : cells.joinedDate,
    monthlyRent: room?.monthlyRent ? String(room.monthlyRent) : "",
  };
}

/**
 * What a box accepts, applied as it is typed or pasted: amounts are digits only
 * ("10,000" → "10000"), a phone keeps a leading +, a date keeps its separators,
 * an email has no spaces. Nepali digits become Western ones.
 */
export function cleanCell(column: SheetColumn, value: string) {
  const digits = westernDigits(value);

  switch (column) {
    case "admissionDue":
    case "depositDue":
    case "depositPaid":
    case "monthlyRent":
    case "oldDues":
      return digits.replace(/\.\d*$/, "").replace(/\D/g, "");
    case "fatherPhone":
    case "localPhone":
    case "motherPhone":
    case "phone":
    case "spousePhone":
      return digits.replace(/(?!^\+)\D/g, "").slice(0, 24);
    case "dateOfBirth":
    case "joinedDate":
      return digits.replace(/[^\d/.-]/g, "");
    case "email":
      return value.replace(/\s/g, "");
    default:
      return value.slice(0, MAX_TEXT[column] ?? value.length);
  }
}

/** `2082-04-15` — the joined date as a Nepali date, which is how the hostel wrote it. */
export function joinedDateText(iso: string | null) {
  if (!iso) return "";

  const { day, month, year } = toBs(new Date(iso));

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const BLANK_CELLS = Object.fromEntries(
  SHEET_COLUMNS.map(({ key }) => [key, MONEY_COLUMNS.includes(key) ? "0" : ""]),
) as SheetRow["cells"];

export function blankSheetRow(): SheetRow {
  return { cells: { ...BLANK_CELLS }, key: newKey(), residentId: null };
}

export function sheetRowFrom(row: ListRow, context: SheetContext): SheetRow {
  const answers = answersFromDetails(row.details);
  const cells: SheetRow["cells"] = {
    ...BLANK_CELLS,
    ...Object.fromEntries(Object.entries(answers).filter(([key]) => key in BLANK_CELLS)),
    // Shown the way it was written — a Nepali date stays one.
    dateOfBirth: row.details?.dateOfBirthAsEntered ?? row.details?.dateOfBirth ?? "",
    admissionDue: String(row.admissionDue ?? 0),
    depositDue: String(row.depositDue ?? 0),
    depositPaid: String(row.depositPaid ?? 0),
    email: row.email,
    fullName: row.fullName,
    idDocument: row.idDocument ? FILE_KEPT : "",
    joinedDate: joinedDateText(row.joinedDate),
    monthlyRent: "",
    oldDues: String(row.oldDues ?? 0),
    paidDay: row.paidTill && row.paidTill.length > 7 ? String(Number(row.paidTill.slice(8))) : "",
    paidTill: row.paidTill ? row.paidTill.slice(0, 7) : "",
    phone: row.phone,
    photo: row.photo ? FILE_KEPT : "",
    residentType: row.residentType ?? "",
    roomNumber: row.roomNumber ?? "",
    roomType: row.roomType,
  };

  return {
    cells: autoFill(cells, cells, context),
    id: row.id,
    key: row.id,
    residentId: row.residentId,
  };
}

/** The list's lines, with empty lines under them to type into. */
export function sheetFrom(rows: ListRow[], context: SheetContext, spare = 20): SheetRow[] {
  return [...rows.map((row) => sheetRowFrom(row, context)), ...Array.from({ length: spare }, blankSheetRow)];
}

/** Nothing typed but the defaults — never saved, never checked. */
export function isBlankSheetRow(row: SheetRow) {
  return (
    !row.residentId &&
    Object.entries(row.cells).every(
      ([column, value]) =>
        !value.trim() ||
        AUTO_COLUMNS.includes(column as SheetColumn) ||
        (MONEY_COLUMNS.includes(column as SheetColumn) && value.trim() === "0"),
    )
  );
}

/** A line's form answers as the server's `details`; null when nothing was filled in. */
export function rowDetails(
  cells: Partial<Record<string, string>>,
  born: ReturnType<typeof readBirthDate>,
): ResidentDetails | null {
  const details = detailsFromAnswers((key) => (key === "dateOfBirth" ? born?.ad : cells[key]));

  return details
    ? { ...details, ...(born ? { dateOfBirthAsEntered: born.entered, dateOfBirthCalendar: born.calendar } : {}) }
    : null;
}

/** Who a family box is about, and the box with their name — a phone with no name would be lost. */
export const PEOPLE: { label: string; name: SheetColumn; rest: SheetColumn[] }[] = [
  { label: "father", name: "fatherName", rest: ["fatherPhone", "fatherOccupation"] },
  { label: "mother", name: "motherName", rest: ["motherPhone", "motherOccupation"] },
  { label: "spouse", name: "spouseName", rest: ["spousePhone", "spouseOccupation"] },
  {
    label: "local guardian",
    name: "localName",
    rest: ["localPhone", "localRelation", "localOccupation", "localAddress"],
  },
];

/**
 * The sheet as list lines — or the cells that can't be read, which nothing is
 * saved past. `keys` names the sheet line behind each of `rows`.
 */
export function readSheet(rows: SheetRow[]): { errors: CellError[]; keys: string[]; rows: SheetOutRow[] } {
  const errors: CellError[] = [];
  const keys: string[] = [];
  const out: SheetOutRow[] = [];

  for (const row of rows) {
    if (isBlankSheetRow(row)) continue;

    const { cells } = row;
    // A line already added is the server's copy; nothing on it is read back.
    const fail = (column: SheetColumn, message: string) =>
      row.residentId ? 0 : errors.push({ column, key: row.key, message });
    const amount = (column: "admissionDue" | "depositDue" | "depositPaid" | "oldDues") => {
      const value = readRupees(cells[column]);

      if (value === undefined) fail(column, "Write only the amount, like 12000.");

      return value ?? null;
    };

    const joined = readJoinedDate(cells.joinedDate);

    if (joined === undefined) fail("joinedDate", "Write the Nepali date like 2082-04-15.");

    const paidTill = cells.paidTill.trim();

    if (paidTill && !isBsPeriod(paidTill)) fail("paidTill", "Choose from the list.");

    const paidDayText = cells.paidDay.trim();
    const paidDay = paidDayText ? Number(paidDayText) : null;

    if (paidDay !== null && !(Number.isInteger(paidDay) && paidDay >= 1 && paidDay <= 32)) fail("paidTill", "Paid to day is 1 to 32.");

    const born = readBirthDate(cells.dateOfBirth);

    if (born === undefined) fail("dateOfBirth", "Write the birth date like 2061-04-15 (Nepali) or 2004-07-30 (English).");

    for (const person of PEOPLE) {
      if (cells[person.name].trim().length < 2 && person.rest.some((column) => cells[column].trim())) {
        fail(person.name, `Write the ${person.label}'s name too.`);
      }

      const phone = person.rest[0]!;

      if (cells[phone] && cells[phone].replace(/\D/g, "").length < 7) fail(phone, "This phone number looks wrong.");
    }

    for (const column of FILE_COLUMNS) {
      if (cells[column] === FILE_BUSY) fail(column, "Still uploading. Wait a moment.");
    }

    const idDocument = fileFromCell(cells.idDocument);
    const photo = fileFromCell(cells.photo);

    keys.push(row.key);
    out.push({
      admissionDue: amount("admissionDue") ?? 0,
      depositDue: amount("depositDue") ?? 0,
      depositPaid: amount("depositPaid") ?? 0,
      details: rowDetails(cells, born),
      email: cells.email.trim(),
      fullName: cells.fullName.trim(),
      ...(row.id ? { id: row.id } : {}),
      ...(idDocument === undefined ? {} : { idDocument }),
      joinedDate: joined ? joined.toISOString() : null,
      // The rate card's, read by the server — the box only shows it.
      monthlyRent: null,
      oldDues: amount("oldDues") ?? 0,
      // A day rides on the month (`2083-09-10`); the server turns it into the month paid and the first day owed.
      paidTill: paidTill ? (paidDay ? `${paidTill}-${String(paidDay).padStart(2, "0")}` : paidTill) : null,
      // No column for it: part paid is taken at the scan desk and on join requests.
      partPaid: 0,
      phone: cells.phone.trim(),
      ...(photo === undefined ? {} : { photo }),
      ...(cells.residentType ? { residentType: cells.residentType as SheetOutRow["residentType"] } : {}),
      roomNumber: cells.roomNumber.trim(),
      roomType: cells.roomType.trim(),
    });
  }

  return { errors, keys, rows: out };
}

/** Beds left for each room type and room once every line of the sheet has its bed; below zero is too many. */
export function bedsLeft(
  rows: SheetRow[],
  free: { name: string; beds: number }[],
  column: "roomNumber" | "roomType",
): Map<string, number> {
  const left = new Map(free.map(({ beds, name }) => [name.trim().toLowerCase(), beds]));

  for (const row of rows) {
    const key = row.cells[column].trim().toLowerCase();

    // A line already added has taken its bed: it is not in the free count.
    if (!row.residentId && left.has(key)) left.set(key, left.get(key)! - 1);
  }

  return left;
}

/** A pasted cell as its box holds it: a list box takes the choice however it was written. */
function pastedCell(column: SheetColumn, value: string, context: SheetContext) {
  switch (column) {
    case "bloodGroup":
      return readBloodGroup(value) ?? "";
    case "food":
      return readChoice(value, FOOD_OPTIONS) ?? "";
    case "gender":
      return readChoice(value, GENDER_OPTIONS) ?? "";
    case "residentType":
      return readChoice(value, RESIDENT_TYPES) ?? "";
    case "roomType":
      return context.rooms.find((room) => room.roomType.toLowerCase() === value.toLowerCase())?.roomType ?? value;
    case "paidTill": {
      const due = readMonthsDue(value);

      return typeof due === "number" ? addBsMonths(context.currentPeriod, -due) : (readBsMonth(value) ?? value);
    }
    default:
      return cleanCell(column, value);
  }
}

/**
 * Rows copied from any spreadsheet, pasted with the cursor on one cell: they fill
 * rightwards and downwards from there, in the Excel file's column order, over
 * lines already added as residents rather than into them. A copied header line
 * is skipped, and so are the two file boxes, which the Excel file does not have. "Months due" pasted into Rent becomes the month rent is paid till.
 * A pasted rent is dropped: that box is the rate card's.
 */
export function pasteIntoSheet(
  rows: SheetRow[],
  at: { column: number; row: number },
  text: string,
  context: SheetContext,
): SheetRow[] {
  const columns = sheetColumns(Boolean(context.numberedRooms))
    .slice(at.column)
    // Nor does the Excel file have "Paid to day": a paste steps over it too.
    .filter((column) => !FILE_COLUMNS.includes(column.key) && column.key !== "paidDay");
  let lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");

  if (/name/i.test(lines[0] ?? "") && /phone/i.test(lines[0] ?? "")) {
    lines = lines.slice(1);
  }

  const next = [...rows];
  let target = at.row;

  for (const line of lines) {
    while (next[target]?.residentId) target += 1;

    while (target >= next.length) next.push(blankSheetRow());

    const row = next[target]!;
    const cells = { ...row.cells };

    line.split("\t").forEach((raw, offset) => {
      const column = columns[offset]?.key;

      if (column && !AUTO_COLUMNS.includes(column)) cells[column] = pastedCell(column, raw.trim(), context);
    });

    next[target] = { ...row, cells: autoFill(cells, row.cells, context) };
    target += 1;
  }

  return next;
}

/** "Is this month paid, or how many months are due?" — stored as the month rent is paid till. */
export function rentStatusOptions(currentPeriod: string, value: string | null, paidDay?: string) {
  const name = (period: string) => BS_MONTHS[Number(period.slice(5)) - 1] ?? period;
  const options = [{ label: "Paid this month", value: currentPeriod }];

  for (let due = 1; due <= 12; due += 1) {
    const from = addBsMonths(currentPeriod, 1 - due);

    options.push({
      label:
        due === 1
          ? `1 month due (${name(currentPeriod)})`
          : `${due} months due (${name(from)} to ${name(currentPeriod)})`,
      value: addBsMonths(currentPeriod, -due),
    });
  }

  for (let ahead = 1; ahead <= 2; ahead += 1) {
    const till = addBsMonths(currentPeriod, ahead);

    options.push({ label: `Paid ahead till ${name(till)}`, value: till });
  }

  if (value && !options.some((option) => option.value === value)) {
    options.push({ label: `Paid till ${formatBsPeriod(value) || value}`, value });
  }

  // With a "Paid to day" the month in each choice is paid only to that day: say what that bills.
  const day = Number(paidDay);

  if (!Number.isInteger(day) || day < 1 || day > 31) return options;

  return options.map((option) => {
    const month = name(option.value);
    const rest = `${month} ${day + 1}`;

    return {
      ...option,
      label:
        option.value > currentPeriod
          ? `Paid ahead to ${month} ${day}`
          : option.value === currentPeriod
            ? `Paid to ${month} ${day} · ${rest} to month end due`
            : `Paid to ${month} ${day} · ${rest} to ${name(currentPeriod)} due`,
    };
  });
}

export function rentStatusLabel(currentPeriod: string, value: string | null) {
  if (!value) return null;

  const month = value.slice(0, 7);

  return rentStatusOptions(currentPeriod, month, value.slice(8)).find((option) => option.value === month)?.label ?? null;
}

/** Which sheet column a checked problem belongs to — the names are the same. */
export function columnOfProblem(field: RowField): SheetColumn {
  return field === "partPaid" ? "paidTill" : field;
}
