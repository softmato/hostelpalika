import { PDFDocument } from "pdf-lib";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { bsPeriodBounds, formatBsPeriod, periodParts } from "@hostel/shared/calendar/bs";
import { documentBsDate, documentInstant, loadInk } from "@/modules/billing/documents/document-parts";
import { MARGIN, PAGE } from "@/modules/billing/documents/theme";
import { Form } from "@/lib/reports/pdf-form";
import { hostelPeriodOf } from "@/lib/hostel-day";
import type { HostelLedger } from "@/modules/finance/invoice-list.service";
import { sanitize } from "@/lib/reports/report-pdf";

/**
 * The hostel statement as a bank-style PDF: money in (credits) and money out
 * (debits) between two Bikram Sambat months, one numbered line each, oldest
 * first, with a running balance — then the totals underneath.
 *
 * Built from the same ledger the app's statement screen reads
 * (`getHostelLedger`), so the paper and the screen cannot disagree. Expenses
 * are on it only when the ledger carries them, which is the owner only.
 */

export type StatementLine = {
  /** Positive. Which column it sits in is `kind`. */
  amount: number;
  at: Date;
  /**
   * `transfer` is cash the owner handed a warden: printed, never summed. The
   * warden's own expenses are the debits, so counting the handover as well
   * would spend the same rupee twice.
   */
  kind: "credit" | "debit" | "transfer";
  particulars: string;
};

export type StatementMonth = { credit: number; debit: number; month: string };

/** One warden's cash box over the statement: handed over and spent in range, left at its end. */
export type StaffCashLine = {
  given: number;
  left: number;
  name: string;
  /** Handed over in range, not yet confirmed by the warden. */
  pending: number;
  spent: number;
};

export type HostelStatement = {
  staff: StaffCashLine[];
  closing: number;
  /** BS `YYYY-MM`, inclusive. */
  from: string;
  lines: StatementLine[];
  months: StatementMonth[];
  /** Net of everything before `from` — the balance brought forward. */
  opening: number;
  to: string;
  totals: { credit: number; debit: number };
};

function validDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

/** Noon Nepal time on a Gregorian `YYYY-MM-DD` — a day with no clock time. */
function nepalNoon(day: string): Date | null {
  return validDate(`${day}T12:00:00+05:45`);
}

/** Every money movement in the ledger, oldest first. */
export function ledgerLines(ledger: HostelLedger): StatementLine[] {
  const lines: StatementLine[] = [];

  for (const entry of ledger.entries) {
    const at = validDate(entry.paidDate) ?? validDate(entry.createdAt);

    if (entry.paidAmount > 0 && at) {
      const what = entry.month ? `${formatBsPeriod(entry.month)} rent` : "One-off charge";
      const who = entry.residentName?.trim() || "a resident";

      lines.push({ amount: entry.paidAmount, at, kind: "credit", particulars: `${what} - ${who}` });
    }
  }

  // The hostel's bank balance when it started with us, at the start of that
  // Nepal day — the app's statement starts its running total from the same row
  // (`openingRow` in apps/mobile/src/lib/hostel-statement.ts), so the PDF's
  // balance is the figure on Home's card. An overdraft is a debit.
  const bank = ledger.openingBalance;
  const bankAt = bank?.amount ? validDate(`${bank.asOf}T00:00:00+05:45`) : null;

  if (bank && bankAt) {
    lines.push({
      amount: Math.abs(bank.amount),
      at: bankAt,
      kind: bank.amount < 0 ? "debit" : "credit",
      particulars: "Opening bank balance",
    });
  }

  // The owner's corrections to the balance, at the minute they were made.
  for (const adjustment of ledger.adjustments ?? []) {
    const at = validDate(adjustment.at);

    if (at && adjustment.amount !== 0) {
      lines.push({
        amount: Math.abs(adjustment.amount),
        at,
        kind: adjustment.amount < 0 ? "debit" : "credit",
        particulars: `Balance adjustment - ${adjustment.reason}`,
      });
    }
  }

  for (const expense of ledger.expenses ?? []) {
    const at = nepalNoon(expense.spentOn);

    if (expense.status !== "RECORDED" || expense.amount <= 0 || !at || expense.cashStatus === "DECLINED") {
      continue;
    }

    if (expense.cashTo) {
      const waiting = expense.cashStatus === "PENDING" ? ", not confirmed yet" : "";

      lines.push({
        amount: expense.amount,
        at,
        kind: "transfer",
        particulars: `Cash to ${expense.cashTo.name} - ${rupees(expense.amount)} (staff cash${waiting})`,
      });
      continue;
    }

    const what = expense.what.trim();
    const label = what ? `${expense.categoryLabel} - ${what}` : expense.categoryLabel;
    const salary = expense.salaryFor ? ` (${expense.salaryFor.name})` : "";
    // A warden's spend names whose cash box it came out of.
    const by = expense.payer === "STAFF" ? ` - by ${expense.recordedBy.name || "staff"}` : "";

    lines.push({ amount: expense.amount, at, kind: "debit", particulars: `${label}${salary}${by}` });
  }

  return lines.sort((left, right) => left.at.getTime() - right.at.getTime());
}

const signed = (line: StatementLine) =>
  line.kind === "credit" ? line.amount : line.kind === "debit" ? -line.amount : 0;

/**
 * Each warden's cash box across the statement: what reached them and what they
 * spent between `start` and `end`, and what they held at `end`.
 */
export function staffCashLines(ledger: HostelLedger, start: number, end: number): StaffCashLine[] {
  const boxes = new Map<string, StaffCashLine & { total: number }>();
  const box = (id: string, name: string) => {
    const entry = boxes.get(id) ?? { given: 0, left: 0, name, pending: 0, spent: 0, total: 0 };

    boxes.set(id, entry);

    return entry;
  };

  for (const expense of ledger.expenses ?? []) {
    const at = nepalNoon(expense.spentOn)?.getTime();

    if (expense.status !== "RECORDED" || at === undefined || at >= end) continue;

    const inRange = at >= start;

    if (expense.cashTo && expense.cashStatus !== "DECLINED") {
      const entry = box(expense.cashTo.userId, expense.cashTo.name);

      if (expense.cashStatus === "ACCEPTED") {
        entry.total += expense.amount;
        if (inRange) entry.given += expense.amount;
      } else if (inRange) {
        entry.pending += expense.amount;
      }
    } else if (expense.payer === "STAFF" && expense.recordedBy.role === "WARDEN") {
      const entry = box(expense.recordedBy.id, expense.recordedBy.name || "Warden");

      entry.total -= expense.amount;
      if (inRange) entry.spent += expense.amount;
    }
  }

  return [...boxes.values()]
    .map(({ total, ...line }) => ({ ...line, left: total }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** The statement between two BS months, inclusive. */
export function buildStatement(ledger: HostelLedger, from: string, to: string): HostelStatement {
  const [first, last] = from <= to ? [from, to] : [to, from];
  const start = bsPeriodBounds(first).start.getTime();
  const end = bsPeriodBounds(last).end.getTime();
  const all = ledgerLines(ledger);

  const opening = all
    .filter((line) => line.at.getTime() < start)
    .reduce((sum, line) => sum + signed(line), 0);
  const lines = all.filter((line) => line.at.getTime() >= start && line.at.getTime() < end);
  const totals = { credit: 0, debit: 0 };
  const byMonth = new Map<string, StatementMonth>();

  for (const line of lines) {
    if (line.kind === "transfer") continue;

    totals[line.kind] += line.amount;

    const month = hostelPeriodOf(line.at);
    const row = byMonth.get(month) ?? { credit: 0, debit: 0, month };

    row[line.kind] += line.amount;
    byMonth.set(month, row);
  }

  return {
    closing: opening + totals.credit - totals.debit,
    from: first,
    lines,
    months: [...byMonth.values()].sort((left, right) => left.month.localeCompare(right.month)),
    opening,
    staff: staffCashLines(ledger, start, end),
    to: last,
    totals,
  };
}

/* ── Drawing ───────────────────────────────────────────────────────────── */

/** `Rs 1,20,000`, and `-Rs 650` for a negative — whole rupees, lakh grouping. */
function rupees(value: number): string {
  const amount = `Rs ${Math.abs(Math.round(value)).toLocaleString("en-IN")}`;

  return Math.round(value) < 0 ? `-${amount}` : amount;
}

function rangeTitle(statement: HostelStatement): string {
  const from = formatBsPeriod(statement.from);

  return statement.from === statement.to ? from : `${from} to ${formatBsPeriod(statement.to)}`;
}

/**
 * The statement in the receipt's layout: the totals first, then every line
 * (the form pages it and repeats the table head), then month by month and
 * each warden's cash box.
 */
export async function renderStatementPdf(
  statement: HostelStatement,
  hostelName: string,
  generatedAt: Date = new Date(),
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const name = sanitize(hostelName).trim() || "Your hostel";

  pdf.setTitle(`${name} - statement ${rangeTitle(statement)}`);
  pdf.setCreator(PLATFORM_NAME);

  const form = new Form(pdf, pdf.addPage([PAGE.width, PAGE.height]), await loadInk(pdf), MARGIN.left, "Account statement", name);

  form.section("Statement details");
  form.fields(false, { label: "Period", value: rangeTitle(statement) }, { label: "Generated on", value: documentBsDate(generatedAt) });
  form.section("Summary");
  form.fields(false, { label: "Opening balance", value: rupees(statement.opening) }, { big: true, label: "Closing balance", value: rupees(statement.closing) });
  form.fields(false, { label: "Money in (credit)", value: rupees(statement.totals.credit) }, { label: "Money out (debit)", value: rupees(statement.totals.debit) });
  form.fields(true, { label: "Net for the period", value: rupees(statement.totals.credit - statement.totals.debit) });

  form.section("Transactions");
  const table = form.openTable(
    { label: "S.N.", weight: 26 },
    { label: "Date (BS)", weight: 104 },
    { label: "Particulars", weight: 169 },
    { label: "Debit", right: true, weight: 70 },
    { label: "Credit", right: true, weight: 70 },
    { label: "Balance", right: true, weight: 75 },
  );
  table.row("", "", "Balance brought forward", "", "", rupees(statement.opening));
  let balance = statement.opening;
  statement.lines.forEach((line, index) => {
    balance += signed(line);
    // A transfer prints in neither column: its amount is in the particulars.
    table.row(
      String(index + 1),
      documentBsDate(line.at),
      sanitize(line.particulars),
      line.kind === "debit" ? rupees(line.amount) : "",
      line.kind === "credit" ? rupees(line.amount) : "",
      rupees(balance),
    );
  });
  if (statement.lines.length === 0) form.note("No money moved in this period.");
  table.total("", "", "Total", rupees(statement.totals.debit), rupees(statement.totals.credit), rupees(statement.closing));

  if (statement.months.length > 1) {
    form.section("Month by month");
    const months = form.openTable(
      { label: "Month", weight: 3 },
      { label: "Debit", right: true, weight: 2 },
      { label: "Credit", right: true, weight: 2 },
      { label: "Net", right: true, weight: 2 },
    );
    for (const m of statement.months) months.row(formatBsPeriod(m.month), rupees(m.debit), rupees(m.credit), rupees(m.credit - m.debit));
  }

  if (statement.staff.length > 0) {
    form.section("Staff cash");
    const staff = form.openTable(
      { label: "Warden", weight: 3.4 },
      { label: "Given", right: true, weight: 1.6 },
      { label: "Spent", right: true, weight: 1.6 },
      { label: "Left with them", right: true, weight: 2 },
    );
    for (const line of statement.staff) {
      const waiting = line.pending > 0 ? ` (${rupees(line.pending)} not confirmed)` : "";
      staff.row(
        sanitize(`${line.name}${waiting}`),
        rupees(line.given),
        rupees(line.spent),
        line.left < 0 ? `Hostel owes ${rupees(-line.left)}` : rupees(line.left),
      );
    }
  }

  form.finish(sanitize(`Generated ${documentInstant(generatedAt)} from live records.`), "Debit is money out, credit is money in.");

  return pdf.save();
}

/** `statement-2083-01-to-2083-06.pdf`. */
export function statementPdfFilename(from: string, to: string): string {
  return from === to ? `statement-${from}.pdf` : `statement-${from}-to-${to}.pdf`;
}

/** A BS period key the calendar can place — guards the route's query. */
export function isStatementPeriod(value: string): boolean {
  return Boolean(periodParts(value));
}
