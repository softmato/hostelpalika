import { PDFDocument } from "pdf-lib";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { formatBsPeriod } from "@hostel/shared/calendar/bs";
import { documentBsDate, documentInstant, loadInk } from "@/modules/billing/documents/document-parts";
import { MARGIN, PAGE } from "@/modules/billing/documents/theme";
import { Form } from "@/lib/reports/pdf-form";
import { sanitize } from "@/lib/reports/report-pdf";

/**
 * Every branch in one PDF: a cover page that puts the branches side by side —
 * one row each, the totals under them — and then each branch's own report or
 * statement, unchanged, in the order the switcher lists them (main first).
 *
 * The branch pages are the single-branch PDFs, copied in rather than redrawn,
 * so a branch's page in the all-branches file is exactly the page that branch
 * would print on its own.
 */

export type OverallKind = "report" | "statement";

/** One branch's figures for the month — whichever the cover of `kind` prints. */
export type OverallBranchFigures = {
  closing: number;
  collected: number;
  due: number;
  isBranch: boolean;
  moneyIn: number;
  moneyOut: number;
  name: string;
  residents: number;
  /** What the branch's wardens still hold (negative: the branch owes them). */
  staffCash: number;
};

export type OverallTable = { headers: string[]; rows: string[][]; total: string[] };

function rupees(value: number): string {
  const amount = `Rs ${Math.abs(Math.round(value)).toLocaleString("en-IN")}`;

  return Math.round(value) < 0 ? `-${amount}` : amount;
}

const COLUMNS: Record<OverallKind, { head: string; value: (row: OverallBranchFigures) => number; money: boolean }[]> = {
  report: [
    { head: "Residents", money: false, value: (row) => row.residents },
    { head: "Collected", money: true, value: (row) => row.collected },
    { head: "Due", money: true, value: (row) => row.due },
    { head: "Spent", money: true, value: (row) => row.moneyOut },
    { head: "Staff cash", money: true, value: (row) => row.staffCash },
  ],
  statement: [
    { head: "Money in", money: true, value: (row) => row.moneyIn },
    { head: "Money out", money: true, value: (row) => row.moneyOut },
    { head: "Net", money: true, value: (row) => row.moneyIn - row.moneyOut },
    { head: "Staff cash", money: true, value: (row) => row.staffCash },
    { head: "Balance", money: true, value: (row) => row.closing },
  ],
};

/** The cover's table: one row per branch, and the column sums. */
export function overallTable(kind: OverallKind, branches: OverallBranchFigures[]): OverallTable {
  const columns = COLUMNS[kind];
  const show = (money: boolean, value: number) => (money ? rupees(value) : value.toLocaleString("en-IN"));

  return {
    headers: ["Branch", ...columns.map((column) => column.head)],
    rows: branches.map((branch) => [
      `${branch.name}${branch.isBranch ? "" : " (main)"}`,
      ...columns.map((column) => show(column.money, column.value(branch))),
    ]),
    total: [
      `All ${branches.length} branches`,
      ...columns.map((column) =>
        show(column.money, branches.reduce((sum, branch) => sum + column.value(branch), 0)),
      ),
    ],
  };
}

/** The cover, then every branch's own PDF appended page for page. */
export async function renderOverallPdf(input: {
  generatedAt?: Date;
  kind: OverallKind;
  parts: Uint8Array[];
  period: string;
  table: OverallTable;
}): Promise<Uint8Array> {
  const generatedAt = input.generatedAt ?? new Date();
  const pdf = await PDFDocument.create();
  const title = input.kind === "report" ? "All branches report" : "All branches statement";
  const period = formatBsPeriod(input.period);

  pdf.setTitle(`${PLATFORM_NAME} - all branches ${input.kind} ${period}`);
  pdf.setCreator(PLATFORM_NAME);

  const form = new Form(pdf, pdf.addPage([PAGE.width, PAGE.height]), await loadInk(pdf), MARGIN.left, title, `${input.table.rows.length} branches`);
  form.section("Report details");
  form.fields(false, { label: "Period", value: period }, { label: "Generated on", value: documentBsDate(generatedAt) });
  form.section("Branches");
  const [first = "Branch", ...money] = input.table.headers;
  const table = form.openTable({ label: first, weight: 2.4 }, ...money.map((label) => ({ label, right: true, weight: 1 })));
  for (const [name = "", ...cells] of input.table.rows) table.row(sanitize(name), ...cells);
  table.total(...input.table.total);
  form.gap(8);
  form.note("Each branch's own pages follow, in this order.");
  form.finish(sanitize(`Generated ${documentInstant(generatedAt)} from live records.`));

  for (const part of input.parts) {
    const source = await PDFDocument.load(part);
    const pages = await pdf.copyPages(source, source.getPageIndices());

    pages.forEach((page) => pdf.addPage(page));
  }

  return pdf.save();
}

export function overallPdfFilename(kind: OverallKind, period: string) {
  return `all-branches-${kind}-${period}.pdf`;
}
