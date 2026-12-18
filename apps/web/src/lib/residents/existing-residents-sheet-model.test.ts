import { fromBs } from "@hostel/shared/calendar/bs";
import { describe, expect, it } from "vitest";

import type { ListRow } from "@/lib/residents/existing-residents.types";
import {
  autoFill,
  bedsLeft,
  blankSheetRow,
  cleanCell,
  fileCell,
  isBlankSheetRow,
  joinedDateText,
  pasteIntoSheet,
  readSheet,
  rentStatusLabel,
  sheetFrom,
} from "@/lib/residents/existing-residents-sheet-model";

const context = {
  currentPeriod: "2083-05",
  rooms: [
    { monthlyRent: 12000, roomType: "Double" },
    { monthlyRent: null, roomType: "Single" },
  ],
};

function listRow(patch: Partial<ListRow> = {}): ListRow {
  return {
    depositPaid: 10000,
    email: "ram@example.com",
    fullName: "Ram Thapa",
    id: "row-1",
    joinedDate: null,
    monthlyRent: null,
    oldDues: 0,
    partPaid: 0,
    paidTill: "2083-04",
    phone: "9841234567",
    residentId: null,
    roomNumber: "",
    roomType: "Double",
    ...patch,
  };
}

describe("the residents sheet", () => {
  it("opens the list with empty lines under it, and saves none of the empty ones", () => {
    const sheet = sheetFrom([listRow()], context, 5);

    expect(sheet).toHaveLength(6);
    expect(readSheet(sheet)).toEqual({
      errors: [],
      keys: ["row-1"],
      rows: [
        {
          admissionDue: 0,
          depositDue: 0,
          depositPaid: 10000,
          details: null,
          email: "ram@example.com",
          fullName: "Ram Thapa",
          id: "row-1",
          idDocument: null,
          // None written: the 1st of the month rent is paid till.
          joinedDate: fromBs({ day: 1, month: 4, year: 2083 }).toISOString(),
          monthlyRent: null,
          oldDues: 0,
          paidTill: "2083-04",
          partPaid: 0,
          phone: "9841234567",
          photo: null,
          roomNumber: "",
          roomType: "Double",
        },
      ],
    });
  });

  it("carries the admission form through the sheet and back", () => {
    const details = {
      dateOfBirth: "2004-07-30",
      dateOfBirthAsEntered: "2061-04-15",
      dateOfBirthCalendar: "BS" as const,
      family: [{ name: "Hari Thapa", occupation: "Farmer", phone: "9800000001", relation: "Father" }],
      gender: "MALE" as const,
    };
    const [row] = sheetFrom([listRow({ details, idDocument: true, residentType: "STUDENT" })], context, 0);

    expect(row!.cells).toMatchObject({ dateOfBirth: "2061-04-15", fatherName: "Hari Thapa", idDocument: "kept" });

    const [out] = readSheet([row!]).rows;

    expect(out!.details).toMatchObject(details);
    expect(out!.residentType).toBe("STUDENT");
    // Already on the line: not sent, so it stays.
    expect(out).not.toHaveProperty("idDocument");
    expect(out!.photo).toBeNull();
  });

  it("holds a save back for a birth date, a phone with no name and a file still going up", () => {
    const [row] = sheetFrom([listRow()], context, 0);
    const cells = { ...row!.cells, dateOfBirth: "12/4", motherPhone: "98", photo: "busy" };

    expect(readSheet([{ ...row!, cells }]).errors.map((error) => error.column)).toEqual([
      "dateOfBirth",
      "motherName",
      "motherPhone",
      "photo",
    ]);
    expect(readSheet([{ ...row!, cells: { ...row!.cells, photo: fileCell({ claimToken: "t", fileAssetId: "a" }) } }]).rows[0]!.photo).toEqual({
      claimToken: "t",
      fileAssetId: "a",
    });
  });

  it("counts the beds left once every line has one", () => {
    const rows = sheetFrom([listRow(), listRow({ id: "b" }), listRow({ id: "c", residentId: "added" })], context);

    expect(bedsLeft(rows, [{ beds: 3, name: "Double" }], "roomType").get("double")).toBe(1);
  });

  it("pastes the form's columns past the two file boxes, reading each choice", () => {
    const [row] = pasteIntoSheet(
      sheetFrom([], context, 1),
      { column: 11, row: 0 },
      "ram@example.com\t2061-04-15\tmale\tstudent\tHari Thapa",
      context,
    );

    expect(row!.cells).toMatchObject({
      dateOfBirth: "2061-04-15",
      email: "ram@example.com",
      fatherName: "Hari Thapa",
      gender: "MALE",
      photo: "",
      residentType: "STUDENT",
    });
  });

  it("shows and reads the joined date as a Nepali date", () => {
    const [row] = sheetFrom([listRow({ joinedDate: "2025-07-31T00:00:00.000Z" })], context, 0);
    const text = row!.cells.joinedDate;

    expect(text).toMatch(/^2082-04-\d{2}$/);
    expect(readSheet([row!]).rows[0]!.joinedDate).toBe("2025-07-31T00:00:00.000Z");
    expect(joinedDateText(null)).toBe("");
  });

  it("names the cells it cannot read", () => {
    const row = blankSheetRow();

    row.cells = { ...row.cells, fullName: "Sita KC", joinedDate: "last year", oldDues: "twelve" };

    expect(readSheet([row]).errors).toEqual([
      { column: "joinedDate", key: row.key, message: "Write the Nepali date like 2082-04-15." },
      { column: "oldDues", key: row.key, message: "Write only the amount, like 12000." },
    ]);
  });

  it("pastes copied rows from the cursor, skipping the header and lines already added", () => {
    const sheet = [
      ...sheetFrom([listRow({ id: "added", residentId: "r1" })], context, 0),
      blankSheetRow(),
    ];
    const pasted = [
      "Full name\tPhone\tRoom type\tMonthly rent (Rs)\tDeposit paid (Rs)\tDeposit due (Rs)\tAdmission fee due (Rs)\tMonths due",
      "Sita KC\t9801234567\tdouble\t11,000\t\t\t\t2",
      "Hari Rai\t9811111111\tSingle\t\t5000\t\t\t0",
    ].join("\r\n");

    const next = pasteIntoSheet(sheet, { column: 0, row: 0 }, `${pasted}\r\n`, context);

    expect(next).toHaveLength(3);
    expect(next[0]!.cells.fullName).toBe("Ram Thapa");
    expect(next[1]!.cells).toMatchObject({
      fullName: "Sita KC",
      joinedDate: "2083-03-01",
      monthlyRent: "12000",
      paidTill: "2083-03",
      roomType: "Double",
    });
    expect(next[2]!.cells).toMatchObject({
      depositPaid: "5000",
      fullName: "Hari Rai",
      monthlyRent: "",
      paidTill: "2083-05",
    });
    // A pasted 11,000 is dropped: the box shows the rate card, and the server reads that, never the box.
    expect(readSheet(next).rows[1]!.monthlyRent).toBeNull();
  });

  it("pastes a column of values into the column the cursor is on", () => {
    const next = pasteIntoSheet([blankSheetRow()], { column: 1, row: 0 }, "9801234567\n9811111111", context);

    expect(next.map((row) => row.cells.phone)).toEqual(["9801234567", "9811111111"]);
  });

  it("keeps letters out of number boxes, and starts the deposit at 0", () => {
    expect(cleanCell("depositPaid", "Rs 10,000.00")).toBe("10000");
    expect(cleanCell("oldDues", "abc")).toBe("");
    expect(cleanCell("phone", "+977 98-4123 4567")).toBe("+9779841234567");
    expect(cleanCell("joinedDate", "२०८२-०४-१५ BS")).toBe("2082-04-15");
    expect(cleanCell("email", " ram @example.com")).toBe("ram@example.com");

    const row = blankSheetRow();

    expect(row.cells.depositPaid).toBe("0");
    expect(row.cells.oldDues).toBe("0");
    expect(isBlankSheetRow(row)).toBe(true);
    expect(isBlankSheetRow({ ...row, id: "saved-blank" })).toBe(true);
  });

  it("fills the rent from the room, and a joined date that follows the rent choice until typed", () => {
    const blank = blankSheetRow().cells;
    const paid = autoFill({ ...blank, paidTill: "2083-05", roomType: "double" }, blank, context);

    expect(paid).toMatchObject({ joinedDate: "2083-05-01", monthlyRent: "12000" });

    // "Paid this month" became "2 months due": the date moves back, so Shrawan is billed in full.
    expect(autoFill({ ...paid, paidTill: "2083-03" }, paid, context).joinedDate).toBe("2083-03-01");

    // Paid ahead: never a joined date in the future.
    expect(autoFill({ ...paid, paidTill: "2083-07" }, paid, context).joinedDate).toBe("2083-05-01");

    const typed = autoFill({ ...paid, joinedDate: "2082-04-15" }, paid, context);

    expect(typed.joinedDate).toBe("2082-04-15");
    expect(autoFill({ ...typed, paidTill: "2083-03" }, typed, context).joinedDate).toBe("2082-04-15");
  });

  it("says the rent the way the list asks it", () => {
    expect(rentStatusLabel("2083-05", "2083-05")).toBe("Paid this month");
    expect(rentStatusLabel("2083-05", "2083-03")).toBe("2 months due (Shrawan to Bhadra)");
    expect(rentStatusLabel("2083-05", null)).toBeNull();
  });
});
