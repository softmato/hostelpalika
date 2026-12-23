import { PDFDocument } from "pdf-lib";

import { formatHostelDateTime } from "@hostel/shared/calendar/bs";

import { exportCellText } from "@/lib/csv";

import type { ReportExport } from "@/lib/reports/report.types";
import { Form } from "@/lib/reports/pdf-form";
import { type DocumentBrand, loadInk } from "@/modules/billing/documents/document-parts";

/**
 * A report export as a PDF — the same table the CSV carries, laid out to be read
 * rather than parsed.
 *
 * ## Why both formats exist
 *
 * A CSV is for a spreadsheet and a PDF is for a person. An owner sending last
 * month's collection to their accountant wants the first; an owner handing the
 * same figures to a bank, a landlord or a family member wants the second.
 *
 * ## Generic, because `ReportExport` already is
 *
 * Every export — the report routes and every list a screen downloads — is a
 * `{ columns, rows }` table by then. So this renders *a table*: one renderer,
 * run on the server for the report routes and in the browser for screen lists.
 *
 * ## The layout
 *
 * The receipt's, through the shared form (`pdf-form.ts`): the wordmark with the
 * title flush right and the scope under it, a band of report details, then the
 * table — columns sized to what they hold, numbers right-aligned, the head
 * repeated on every page, page n of N. Landscape once wider than six columns.
 *
 * ## Not `receipt-pdf.ts`
 *
 * That module builds **financial instruments** — a receipt and a resident's
 * statement — with anti-forgery furniture. A report is an aggregate with no such
 * standing and must not carry those marks.
 */

const PORTRAIT = { height: 841.89, width: 595.28 } as const;
const BODY_SIZE = 9;

/**
 * `pdf-lib`'s standard fonts are WinAnsi, which throws on anything outside it —
 * a Devanagari hostel name, an em dash, a rupee sign. Sanitising beats crashing
 * a download, and the same trade is documented in `receipt-pdf.ts`.
 */
export function sanitize(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    // The middle dot of the one date format is in WinAnsi; keep it.
    .replace(/[^\x20-\x7E·]/g, "");
}

/** A cell as a person reads it: a counted column's digits are grouped, 4,08,000. */
function cellText(value: unknown, count?: boolean) {
  return count && typeof value === "number" ? Math.round(value).toLocaleString("en-IN") : exportCellText(value);
}

const NUMERIC = /^-?[\d,]+(\.\d+)?%?$/;

export type ReportPdfInput = {
  /** The hostel's Custom Branding; without it the platform's wordmark stands. */
  brand?: DocumentBrand | null;
  generatedAt: Date;
  /** "Last 6 months", "Everything" — what the rows cover. Optional. */
  period?: string;
  /** The hostel, or the platform. Blank when the caller spans several hostels. */
  scopeName: string;
  /** What the reader is looking at — "Collection", "Occupancy". */
  title: string;
} & Pick<ReportExport, "columns" | "rows">;

/** The receipt's layout through the shared form; landscape past six columns. */
export async function renderReportPdf(input: ReportPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const ink = await loadInk(pdf, input.brand);
  const title = sanitize(input.title);

  pdf.setTitle(title);
  pdf.setProducer("HostelPalika");

  const wide = input.columns.length > 6;
  const page = pdf.addPage(wide ? [PORTRAIT.height, PORTRAIT.width] : [PORTRAIT.width, PORTRAIT.height]);
  const rows = input.rows.map((row) => input.columns.map((column) => sanitize(cellText(row[column.key], column.count))));
  const sample = rows.slice(0, 300);

  // Widths from what each column holds (header and a sample of rows); a column
  // is numeric, and aligns right, when every filled cell is a number.
  const columns = input.columns.map((column, index) => {
    const label = sanitize(column.label);
    const filled = rows.map((row) => row[index] ?? "").filter(Boolean);
    const widest = Math.max(
      ink.bold.widthOfTextAtSize(label, BODY_SIZE),
      ...sample.map((row) => ink.regular.widthOfTextAtSize(row[index] ?? "", BODY_SIZE)),
    );

    return { label, right: filled.length > 0 && filled.every((cell) => NUMERIC.test(cell)), weight: Math.min(Math.max(widest + 12, 44), 220) };
  });

  const form = new Form(pdf, page, ink, wide ? 40 : 56, title, sanitize(input.scopeName));
  form.section("Report details");
  form.fields(
    false,
    { label: "Generated on", value: sanitize(formatHostelDateTime(input.generatedAt)) },
    { label: "Period", value: sanitize(input.period ?? "") },
  );
  form.fields(false, { label: "Rows", value: `${rows.length} ${rows.length === 1 ? "row" : "rows"}` });
  form.section(title);
  const table = form.openTable(...columns);
  if (rows.length === 0) form.note("Nothing to report for this period.");
  for (const row of rows) table.row(...row);
  form.finish(`HostelPalika - ${title}.`);

  return pdf.save();
}
