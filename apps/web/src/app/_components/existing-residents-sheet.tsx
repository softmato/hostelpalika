"use client";

import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { AlertTriangle, CheckCircle2, Loader2 } from "@/components/icons";
import { useEffect, useMemo, useRef, useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import type { CheckResult, ListRow, RowProblem } from "@/lib/residents/existing-residents.types";
import {
  AUTO_COLUMNS,
  autoFill,
  bedsLeft,
  blankSheetRow,
  cleanCell,
  columnOfProblem,
  FILE_BUSY,
  FILE_COLUMNS,
  fileCell,
  isBlankSheetRow,
  pasteIntoSheet,
  readSheet,
  rentStatusOptions,
  sheetColumns,
  sheetFrom,
  type SheetColumn,
  type SheetContext,
  type SheetOutRow,
  type SheetRow,
} from "@/lib/residents/existing-residents-sheet-model";
import { BLOOD_GROUPS, FOOD_OPTIONS, GENDER_OPTIONS, RESIDENT_TYPES } from "@/lib/residents/resident-details-form";
import { uploadRegistrationDocument } from "@/lib/uploads/registration-document";

import { shrinkImage } from "./applicant-uploads";
import { RoleButton } from "./portal-dashboard-ui";
import { focusCell, SheetGrid, type SheetGridColumn } from "./sheet-grid";

/**
 * "Fill in sheet" — the Excel file's columns as a full-screen grid, for anyone
 * whose Excel won't type (docs/EXISTING_RESIDENTS.md). Arrow keys and Enter move
 * between cells, rows copied from any spreadsheet paste in, and saving writes
 * straight to the same list the page shows — no file to download and upload.
 *
 * Every box is checked as it is typed, by the same check the list is saved
 * through (`onCheck`), and each room choice says how many beds are left. Only
 * the starred columns are needed here; the rest is the admission form, and what
 * is left empty the resident fills when they open the portal.
 */

type Props = {
  check: CheckResult | null;
  currentPeriod: string;
  hostelName: string;
  /** Checks the lines as they stand, without saving them. One answer per line, in order. */
  onCheck: (rows: SheetOutRow[], signal: AbortSignal) => Promise<CheckResult>;
  onClose: () => void;
  /** Saves the lines and returns the checked list. */
  onSave: (rows: SheetOutRow[]) => Promise<{ check: CheckResult | null; rows: ListRow[] }>;
  /** The list line to put the cursor on. */
  openAt?: string | null;
  /** Numbered rooms when the hostel keeps floors and rooms; null hides the Room no. column. */
  numberedRooms: { floor: number; free: number; number: string; roomType: string }[] | null;
  /** Each room type with its free beds and its rate-card rent, which fills the rent box. */
  rooms: (SheetContext["rooms"][number] & { freeBeds: number })[];
  rows: ListRow[];
  tone: "admin" | "platform";
};

/** "Ground floor", "1st floor", "Basement". */
function floorName(floor: number) {
  if (floor === 0) return "Ground floor";
  if (floor < 0) return floor === -1 ? "Basement" : `Basement ${-floor}`;
  const tens = floor % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[floor % 10] ?? "th";
  return `${floor}${suffix} floor`;
}

const INPUT_MODES: Partial<Record<SheetColumn, SheetGridColumn["inputMode"]>> = {
  paidDay: "numeric",
  dateOfBirth: "numeric",
  admissionDue: "numeric",
  depositDue: "numeric",
  depositPaid: "numeric",
  email: "email",
  fatherPhone: "tel",
  joinedDate: "numeric",
  localPhone: "tel",
  monthlyRent: "numeric",
  motherPhone: "tel",
  oldDues: "numeric",
  phone: "tel",
  spousePhone: "tel",
  wardNo: "numeric",
};

const PLACEHOLDERS: Partial<Record<SheetColumn, string>> = {
  paidDay: "Whole month",
  dateOfBirth: "2061-04-15",
  joinedDate: "2082-04-15",
};

/** The form's choice boxes. Each can go back to empty: the resident fills it later. */
const CHOICES: Partial<Record<SheetColumn, readonly (readonly [string, string])[]>> = {
  bloodGroup: BLOOD_GROUPS.map((group) => [group, group]),
  food: FOOD_OPTIONS,
  gender: GENDER_OPTIONS,
  residentType: RESIDENT_TYPES,
};
const EMPTY = { label: "", value: "" };

const fileButton = (value: string) => ({
  filled: Boolean(value) && value !== FILE_BUSY,
  label: value === FILE_BUSY ? "Uploading…" : value ? "Added" : "Resident adds it",
});

/** One line's problems, as the last check of what is on screen found them. */
type Live = { listProblems: string[]; rows: Map<string, RowProblem[]> };

const NO_PROBLEMS: RowProblem[] = [];

export function ExistingResidentsSheet({
  check: firstCheck,
  currentPeriod,
  hostelName,
  numberedRooms,
  onCheck,
  onClose,
  onSave,
  openAt,
  rooms,
  rows: listRows,
  tone,
}: Props) {
  const { confirm, confirmDialog } = useConfirm();
  const context = useMemo(() => ({ currentPeriod, numberedRooms, rooms }), [currentPeriod, numberedRooms, rooms]);
  const [rows, setRows] = useState<SheetRow[]>(() => sheetFrom(listRows, context));
  const [live, setLive] = useState<Live>(() => liveFrom(firstCheck, (firstCheck?.rows ?? []).map((row) => row.id)));
  const [changed, setChanged] = useState(false);
  const [active, setActive] = useState({ column: 0, row: 0 });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileFor, setFileFor] = useState<{ column: SheetColumn; key: string } | null>(null);
  // The line asked for, or the first empty line under the list.
  const [startAt] = useState(() => {
    const chosen = listRows.findIndex((row) => row.id === openAt);

    return chosen >= 0 ? chosen : listRows.length;
  });

  const shown = useMemo(() => sheetColumns(Boolean(numberedRooms)), [numberedRooms]);
  const typesLeft = bedsLeft(rows, rooms.map((room) => ({ beds: room.freeBeds, name: room.roomType })), "roomType");
  const roomsLeft = bedsLeft(
    rows,
    (numberedRooms ?? []).map((room) => ({ beds: room.free, name: room.number })),
    "roomNumber",
  );
  // As text, so the columns (and every line with them) are only rebuilt when a bed is taken.
  const leftKey = JSON.stringify([...typesLeft, ...roomsLeft]);

  const columns = useMemo(() => {
    const beds = (left: number, chosen: boolean) =>
      left > 0 || (chosen && left === 0) ? `${left} left` : "full";

    return shown.map((column): SheetGridColumn => {
      const choices = CHOICES[column.key];
      const options: SheetGridColumn["options"] =
        column.key === "roomNumber"
          ? (value) => [
              EMPTY,
              ...(numberedRooms ?? []).map((room) => {
                const left = roomsLeft.get(room.number.trim().toLowerCase()) ?? 0;

                return {
                  disabled: left <= 0 && room.number !== value,
                  label: `${room.number} · ${floorName(room.floor)} · ${roomTypeLabel(room.roomType)} · ${beds(left, room.number === value)}`,
                  value: room.number,
                };
              }),
            ]
          : column.key === "roomType"
            ? (value) => [
                ...(value && !rooms.some((room) => room.roomType === value) ? [{ label: value, value }] : []),
                ...rooms.map((room) => {
                  const left = typesLeft.get(room.roomType.trim().toLowerCase()) ?? 0;

                  return {
                    disabled: left <= 0 && room.roomType !== value,
                    label: `${room.roomType} · ${beds(left, room.roomType === value)}`,
                    value: room.roomType,
                  };
                }),
              ]
            : column.key === "paidTill"
              ? (value, cells) => rentStatusOptions(currentPeriod, value || null, cells.paidDay)
              : choices
                ? () => [EMPTY, ...choices.map(([value, label]) => ({ label, value }))]
                : undefined;

      return {
        ...column,
        button: FILE_COLUMNS.includes(column.key) ? fileButton : undefined,
        inputMode: INPUT_MODES[column.key],
        options,
        placeholder: PLACEHOLDERS[column.key],
        readOnly: AUTO_COLUMNS.includes(column.key),
      };
    });
    // `leftKey` stands for the two maps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPeriod, leftKey, numberedRooms, rooms, shown]);

  const read = useMemo(() => readSheet(rows), [rows]);
  const cellErrors = useMemo(
    () => new Map(read.errors.map((error) => [`${error.key}:${error.column}`, error.message])),
    [read],
  );
  // The cursor's own line, for holding back "not filled in yet" while it is being filled in.
  const typingKey = rows[active.row]?.key;

  const latest = useRef({ onCheck, read });

  useEffect(() => {
    latest.current = { onCheck, read };
  });

  // What is checked: not the files, which no check reads.
  const toCheck = JSON.stringify(read.rows.map(({ details: _, idDocument: __, photo: ___, ...row }) => row));

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const { onCheck: ask, read: now } = latest.current;

      if (!now.rows.length) {
        setLive(liveFrom(null, []));

        return;
      }

      ask(now.rows, abort.signal)
        .then((check) => (abort.signal.aborted ? undefined : setLive(liveFrom(check, now.keys))))
        // Saving checks again, so a missed check costs nothing but the early word.
        .catch(() => undefined);
    }, 400);

    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [toCheck]);

  /** What is wrong on a line now. A new line being typed is not told off for the boxes it has not reached. */
  const problemsOf = (row: SheetRow) => {
    const found = live.rows.get(row.key);

    if (!found?.length || isBlankSheetRow(row)) return NO_PROBLEMS;

    return row.id || row.key !== typingKey
      ? found
      : found.filter((problem) => row.cells[columnOfProblem(problem.field)].trim());
  };
  const filled = rows.filter((row) => !isBlankSheetRow(row)).length;
  const wrongLines = new Set([
    ...read.errors.map((error) => error.key),
    ...rows.filter((row) => problemsOf(row).length > 0).map((row) => row.key),
  ]);
  const columnIndex = (key: SheetColumn) => shown.findIndex((column) => column.key === key);

  function setCell(key: string, column: SheetColumn, value: string) {
    setRows((current) =>
      current.map((row) =>
        row.key === key
          ? { ...row, cells: autoFill({ ...row.cells, [column]: cleanCell(column, value) }, row.cells, context) }
          : row,
      ),
    );
    setChanged(true);
    setMessage("");
  }

  function pickFile(row: SheetRow, column: SheetColumn) {
    if (row.cells[column] === FILE_BUSY) return;

    setFileFor({ column, key: row.key });
    fileInput.current?.click();
  }

  /** Up the moment it is chosen, privately; saving the sheet ties it to the hostel. */
  async function attach(at: { column: SheetColumn; key: string }, picked: File) {
    if (at.column === "photo" && !picked.type.startsWith("image/")) {
      setMessage("Choose a photo: JPG, PNG or WebP.");

      return;
    }

    const before = rows.find((row) => row.key === at.key)?.cells[at.column] ?? "";

    setCell(at.key, at.column, FILE_BUSY);

    try {
      const file = await shrinkImage(picked);

      setCell(at.key, at.column, fileCell(await uploadRegistrationDocument(file, at.column === "photo" ? "Photo" : "Document")));
    } catch {
      setCell(at.key, at.column, before);
      setMessage("That file could not be uploaded. Try again, or use a smaller one.");
    }
  }

  function onPaste(at: { column: number; row: number }, text: string) {
    setRows((current) => pasteIntoSheet(current, at, text, context));
    setChanged(true);
    setMessage("");
  }

  function removeLine(key: string) {
    setRows((current) => current.filter((row) => row.key !== key));
    setChanged(true);
  }

  async function save(close: boolean) {
    const firstError = read.errors[0];

    if (firstError) {
      const row = rows.findIndex((line) => line.key === firstError.key);

      setMessage(`Line ${row + 1}: ${firstError.message}`);
      focusCell(row, columnIndex(firstError.column));

      return;
    }

    setSaving(true);
    setMessage("");

    try {
      const result = await onSave(read.rows);

      if (close) {
        onClose();

        return;
      }

      setRows(sheetFrom(result.rows, context));
      setLive(liveFrom(result.check, result.rows.map((row) => row.id)));
      setChanged(false);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function close() {
    if (changed) {
      const ok = await confirm({
        actionLabel: "Close without saving",
        description: "What you typed in the sheet is not saved to the list.",
        title: "Close without saving?",
        tone: "destructive",
      });

      if (!ok) return;
    }

    onClose();
  }

  function nextProblem() {
    for (let step = 1; step <= rows.length; step += 1) {
      const index = (active.row + step) % rows.length;
      const row = rows[index]!;
      const column =
        read.errors.find((error) => error.key === row.key)?.column ??
        (problemsOf(row)[0] ? columnOfProblem(problemsOf(row)[0]!.field) : null);

      if (column) {
        focusCell(index, Math.max(columnIndex(column), 0));

        return;
      }
    }
  }

  const activeRow = rows[active.row];
  const activeColumn = shown[active.column];
  const activeError = activeRow ? cellErrors.get(`${activeRow.key}:${activeColumn?.key}`) : undefined;
  const activeProblems = activeRow ? problemsOf(activeRow) : NO_PROBLEMS;
  const titleOf = (row: SheetRow, column: string) =>
    cellErrors.get(`${row.key}:${column}`) ??
    problemsOf(row).find((problem) => columnOfProblem(problem.field) === column)?.message;

  return (
    <SheetGrid
      actions={
        <>
          {wrongLines.size ? (
            <RoleButton onClick={nextProblem} tone={tone} type="button" variant="outline">
              <AlertTriangle className="size-4 text-warning" />
              Next problem
            </RoleButton>
          ) : null}
          <RoleButton disabled={saving} onClick={() => void save(false)} tone={tone} type="button" variant="outline">
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Save
          </RoleButton>
          <RoleButton disabled={saving} onClick={() => void save(true)} tone={tone} type="button">
            Save and close
          </RoleButton>
        </>
      }
      active={active}
      cellTitle={titleOf}
      columns={columns}
      isFlagged={(row, column) => Boolean(titleOf(row, column))}
      isLocked={(row) => Boolean(row.residentId)}
      label="Residents sheet"
      marker={(row) => (row.residentId ? <CheckCircle2 className="mx-auto size-3.5 text-success" /> : null)}
      onActiveChange={setActive}
      onCellChange={(row, column, value) => setCell(row.key, column as SheetColumn, value)}
      onCellPress={(row, column) => pickFile(row, column as SheetColumn)}
      onClose={() => void close()}
      onGrow={() => setRows((current) => [...current, ...Array.from({ length: 10 }, blankSheetRow)])}
      onPaste={onPaste}
      onRemove={(row) => removeLine(row.key)}
      openAt={startAt}
      rows={rows}
      status={
        message ? (
          <span className="text-destructive">{message}</span>
        ) : activeError ? (
          <span className="text-warning">
            Line {active.row + 1} · {activeError}
          </span>
        ) : activeProblems.length ? (
          <span className="text-warning">
            Line {active.row + 1} · {activeProblems.map((problem) => problem.message).join(" · ")}
          </span>
        ) : activeRow?.residentId ? (
          <span className="text-muted-foreground">Line {active.row + 1} · Already added as a resident</span>
        ) : live.listProblems.length ? (
          <span className="text-warning">{live.listProblems.join(" · ")}</span>
        ) : (
          <span className="text-muted-foreground">
            Line {active.row + 1} · {activeColumn?.label}
            {activeColumn && AUTO_COLUMNS.includes(activeColumn.key) ? " · fills itself from the rate card" : null}
            {activeColumn && FILE_COLUMNS.includes(activeColumn.key)
              ? " · click to upload, or leave it and the resident adds it. Delete removes it."
              : null}
          </span>
        )
      }
      subtitle={
        <>
          <span className="text-destructive">*</span> is needed. The resident fills what you leave empty when they open
          the portal.
        </>
      }
      summary={
        <>
          {filled} {filled === 1 ? "resident" : "residents"}
          {wrongLines.size ? <span className="text-warning"> · {wrongLines.size} need fixing</span> : null}
          {changed ? " · not saved" : ""}
        </>
      }
      title={`Residents sheet · ${hostelName}`}
    >
      {confirmDialog}
      <input
        accept={fileFor?.column === "photo" ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];

          event.target.value = "";
          if (file && fileFor) void attach(fileFor, file);
        }}
        ref={fileInput}
        type="file"
      />
    </SheetGrid>
  );
}

/** A check's answers by sheet line. `keys` names the line behind each answer. */
function liveFrom(check: CheckResult | null, keys: string[]): Live {
  return {
    listProblems: check?.listProblems ?? [],
    rows: new Map((check?.rows ?? []).map((row, index) => [keys[index] ?? row.id, row.problems])),
  };
}
