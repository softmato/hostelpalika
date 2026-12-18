import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFDocument as PDFDocumentType } from "pdf-lib";

import { formatNPR } from "@/modules/finance/money";
import { loadInk } from "@/modules/billing/documents/document-parts";
import { Form } from "@/lib/reports/pdf-form";
import { PLATFORM_NAME, PLATFORM_NAME_PARTS, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";

/**
 * Renders a receipt as a PDF (target §4.4, current §7.12).
 *
 * The resident's "Download Statement" button has had no handler since it was
 * built: there is no PDF, no printable view and no download anywhere in the
 * product, so a resident who needs proof of rent for a visa, a loan or a
 * landlord has nothing to show. This is the smallest honest fix — one page, the
 * facts, nothing decorative.
 *
 * `pdf-lib` rather than a headless browser: pure JavaScript, no native build, no
 * Chromium in a serverless function (§10.1 decision 5). Standard PDF fonts only,
 * which is also why every value is rendered through {@link sanitize} — WinAnsi
 * cannot encode Devanagari, and an unencodable character throws mid-render
 * rather than dropping a glyph.
 */

/**
 * The token stamped into every PDF this module produces (plan item 3.4 follow-on).
 *
 * A receipt is a document *we* issue saying the hostel received money. It is not
 * a resident's evidence that they paid — and yet it looks exactly like the sort
 * of file a payment proof is, so it was accepted as one: a resident could
 * download September's receipt and submit it as proof for August, and every
 * check went green.
 *
 * Stamping the file is what makes that detectable at all. A content hash cannot
 * do it — each render is a fresh document for a different month — and asking a
 * reviewer to notice is asking them to recognise their own template in a
 * thumbnail.
 *
 * Written into the PDF's **metadata**, and read back by parsing rather than by
 * scanning the raw bytes. Scanning does not work and it is worth recording why,
 * because the byte-scan version looks obviously correct: pdf-lib packs the Info
 * dictionary into a Flate-compressed object stream, and encodes metadata strings
 * as hex-wrapped UTF-16BE even with `useObjectStreams: false`. The marker is
 * never present as readable ASCII in the file.
 *
 * The token is deliberately distinctive enough that it cannot appear in a bank's
 * own receipt by accident.
 */
export const SYSTEM_DOCUMENT_MARKER = "HOSTELDAYS-SYSTEM-DOCUMENT";

/**
 * The **printed** marker, for the case the metadata one cannot reach.
 *
 * The metadata stamp survives a download and a re-save. It does not survive a
 * *screenshot* — and a screenshot of the receipt is precisely the file a resident
 * uploads, because it is what their phone gives them when they tap the PDF. The
 * marker is gone, the receipt looks like a payment record by every OCR signal it
 * has (provider name, currency, an amount, a date), and it carries this invoice's
 * reference code because we printed it there ourselves. That is the strongest
 * corroboration in the system, and it went green on our own document.
 *
 * So the same fact is also stated in ink, in two independent forms:
 *
 * - {@link RECEIPT_NUMBER_PATTERN} — the receipt number's own shape. Distinctive
 *   because we mint it: `RCP`, a hostel prefix, a period and a sequence. Nothing
 *   a bank prints looks like this.
 * - {@link SYSTEM_DOCUMENT_FOOTER} — the sentence at the foot of every page,
 *   matched loosely enough to survive a recogniser losing a word.
 *
 * Either one is enough. Both are checked against OCR'd text, so a hit is not
 * certain the way the metadata read is — which is why the caller uses it to
 * *refuse the claim*, with copy that assumes an honest mistake, rather than to
 * flag anything as fraud.
 */
export const RECEIPT_NUMBER_PATTERN = /\bRCP[-\s]?[A-Z]{3}[-\s]?\d{4}[-\s]?\d{2}[-\s]?\d{5}\b/i;

/** The footer sentence, minus the wording a recogniser is likely to mangle. */
export const SYSTEM_DOCUMENT_FOOTER = /not\s+a\s+proof[-\s]?of[-\s]?payment\s+upload/i;

/** Where a certified receipt's code is checked — printed, and behind the QR. */
export function receiptVerifyUrl(certificationCode: string): string {
  return `${PLATFORM_SITE_URL}/verify-receipt?code=${encodeURIComponent(certificationCode)}`;
}

/** Printed on every page, and half of why {@link SYSTEM_DOCUMENT_FOOTER} matches. */
function footerLine(kind: "receipt" | "statement"): string {
  return kind === "receipt"
    ? "Computer-generated receipt. Not a proof-of-payment upload."
    : "Computer-generated statement issued by the hostel. Not a proof-of-payment upload.";
}

/** What kind of document the marker was found in. */
export type SystemDocumentKind = "RECEIPT" | "STATEMENT";

/** The metadata fields the marker is written to, and read back from. */
export const SYSTEM_DOCUMENT_FIELDS = ["Subject", "Creator", "Keywords"] as const;

function stampSystemDocument(pdf: PDFDocumentType, kind: SystemDocumentKind) {
  const stamp = `${SYSTEM_DOCUMENT_MARKER}-${kind}`;

  // Three fields rather than one: any single survivor is enough, and a resident
  // re-exporting the file through another PDF tool may drop some of them.
  //
  // **Not `Producer`** — pdf-lib overwrites that with its own name on every
  // save, so a marker written there is gone by the time the file exists.
  pdf.setSubject(stamp);
  pdf.setCreator(stamp);
  pdf.setKeywords([stamp]);
}

export type ReceiptPdfInput = {
  amount: number;
  /**
   * Set only on a Resident Offer Program receipt: reference quoted, payment
   * verified. It is what turns the stamp green and what `/verify-receipt` looks up.
   */
  certificationCode?: string | null;
  /**
   * What the money buys, as dates rather than a month string.
   *
   * `2026-08` is unambiguous to us and not to a landlord, a visa officer or a
   * bank — the three readers a receipt is actually produced for. They ask "paid
   * for which dates", and a receipt that answers "2026-08" makes them ask again.
   *
   * Optional because not every invoice covers a span: an admission fee or a
   * deposit buys no period at all, and inventing one for it would be a worse
   * answer than omitting the line.
   */
  coversFrom?: Date | null;
  coversTo?: Date | null;
  hostelName: string;
  /** What the bill was made of — drawn only when it is more than one line (a fine, khata). */
  invoiceLines?: { amount: number; description: string }[];
  invoicePeriod?: string | null;
  issuedAt: Date;
  method?: string | null;
  receiptNumber: string;
  referenceCode?: string | null;
  residentName: string;
  /** `Room 204, Double Sharing` — see `roomLabel`. Empty when the resident has neither. */
  room?: string | null;
  voidReason?: string | null;
  voidedAt?: Date | null;
};

/**
 * The room as a resident would write it on the paper form: number first, then
 * the type. `SINGLE` (an old enum-style value) reads as `Single`.
 */
export function roomLabel(roomNumber?: string | null, roomType?: string | null): string {
  let type = (roomType ?? "").trim().replace(/_/g, " ");
  if (type && type === type.toUpperCase()) {
    type = type.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  const number = (roomNumber ?? "").trim();
  if (number && type) return `Room ${number}, ${type}`;
  if (number) return `Room ${number}`;
  return type;
}

/**
 * Standard-font PDFs are WinAnsi-encoded, and a hostel or resident name in
 * Devanagari — which this product has plenty of — would throw when drawn.
 * Unencodable characters become `?` so the receipt still renders; the name is
 * degraded, but a receipt that exists beats an exception on download.
 */
function sanitize(text: string): string {
  return text.replace(/[^ -~]/g, "?");
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * `01 Aug 2026` — for the coverage window only.
 *
 * Spelled rather than numeric because the coverage line is the one a human reads
 * aloud, and `08/09/2026` is two different days depending on which side of the
 * world the reader learned to write dates on. Everything else on the page stays
 * ISO, which is unambiguous for exactly the opposite reason.
 */
function formatLongDate(date: Date): string {
  return `${String(date.getUTCDate()).padStart(2, "0")} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

type Page = ReturnType<PDFDocumentType["addPage"]>;
type Font = Awaited<ReturnType<PDFDocumentType["embedFont"]>>;

const BRAND_GREEN = rgb(0.04, 0.54, 0.29); // #0a8a4b — the wordmark only
/**
 * Every word on a receipt is pure black. A receipt is printed on office
 * printers, photographed and faxed; grey text is the first thing to vanish.
 */
const INK = rgb(0, 0, 0);
/** The stamp's green, darker than the brand so it survives a cheap printer. */
const STAMP_GREEN = rgb(0.01, 0.36, 0.18);

/**
 * The stamp (target §4.4) — the most legible part of the page to someone holding
 * a printout and asking whether it is genuine.
 *
 * Drawn rather than an embedded image, so nothing outside this function draws
 * this box with this receipt's number in it. Two forms:
 *
 * - **Certified** — green, `RESIDENT OFFER PROGRAM`, and the certification code:
 *   the payment quoted its reference and was verified, and anyone can check the
 *   code at `/verify-receipt`.
 * - **Paid** — ink, no programme line: money received without its reference
 *   (an adjustment, or the platform's own fee-off), so it is receipted but not certified.
 */
function drawStamp(
  page: Page,
  fonts: { bold: Font; regular: Font },
  input: { certificationCode?: string | null; receiptNumber: string },
  y: number,
): number {
  const certified = Boolean(input.certificationCode);
  const accent = certified ? STAMP_GREEN : INK;
  const width = 236;
  const height = certified ? 90 : 76;
  const x = 595.28 - 56 - width;

  page.drawRectangle({
    borderColor: accent,
    borderWidth: 2,
    color: rgb(0.96, 0.98, 0.97),
    height,
    width,
    x,
    y: y - height,
  });

  page.drawText(certified ? "CERTIFIED" : "PAID", {
    color: accent,
    font: fonts.bold,
    size: 17,
    x: x + 16,
    y: y - 26,
  });
  page.drawText(
    certified
      ? sanitize(OFFER_PROGRAM_TITLE.toUpperCase())
      : `RECEIPTED BY ${PLATFORM_NAME.toUpperCase()}`,
    { color: INK, font: fonts.bold, size: 11, x: x + 16, y: y - 44 },
  );

  // The number is inside the stamp as well as in the table above it. A stamp
  // that does not name the document it certifies certifies every document.
  let line = y - 62;

  if (input.certificationCode) {
    page.drawText(sanitize(input.certificationCode), {
      color: INK,
      font: fonts.bold,
      size: 12,
      x: x + 16,
      y: line,
    });
    line -= 16;
  }

  page.drawText(sanitize(input.receiptNumber), {
    color: INK,
    font: fonts.regular,
    size: 10,
    x: x + 16,
    y: line,
  });

  return height;
}

/**
 * The programme name, duplicated from the resident-facing module on purpose.
 *
 * `resident-offer-program.tsx` is a client component, and importing it here would
 * drag React into a PDF renderer that runs in a route handler. The name is a
 * three-word string that changes approximately never; the coupling would be
 * permanent.
 */
export const OFFER_PROGRAM_TITLE = "Resident Offer Program";

export async function renderReceiptPdf(input: ReceiptPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]); // A4, points.
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const ink = INK;
  const muted = INK;
  const margin = 56;
  let cursor = 785;

  const write = (
    text: string,
    options: { bold?: boolean; color?: typeof ink; size?: number; y?: number } = {},
  ) => {
    page.drawText(sanitize(text), {
      color: options.color ?? ink,
      font: options.bold ? bold : regular,
      size: options.size ?? 11,
      x: margin,
      y: options.y ?? cursor,
    });
  };

  // HostelPalika issues the document; the hostel is who was paid. The wordmark
  // is two-tone, as everywhere else the platform names itself.
  page.drawText(PLATFORM_NAME_PARTS.head, { color: ink, font: bold, size: 20, x: margin, y: cursor });
  page.drawText(PLATFORM_NAME_PARTS.tail, {
    color: BRAND_GREEN,
    font: bold,
    size: 20,
    x: margin + bold.widthOfTextAtSize(PLATFORM_NAME_PARTS.head, 20),
    y: cursor,
  });
  const title = "PAYMENT RECEIPT";
  page.drawText(title, {
    color: muted,
    font: bold,
    size: 10,
    x: 595.28 - margin - bold.widthOfTextAtSize(title, 10),
    y: cursor + 4,
  });
  cursor -= 20;
  write(`Issued on behalf of ${input.hostelName}`, { color: muted, size: 12 });
  cursor -= 22;
  page.drawLine({ color: ink, end: { x: 595.28 - margin, y: cursor }, start: { x: margin, y: cursor }, thickness: 1.5 });
  cursor -= 26;

  // Laid out like the hostel's paper form: a shaded band per section, then
  // label-over-value fields on a ruled line, two to a row. A reader finds a
  // fact by its label, and the page reads as a filled-in document.
  const contentWidth = 595.28 - 2 * margin;
  const column = contentWidth / 2;
  const section = (title: string) => {
    page.drawRectangle({ color: rgb(0.93, 0.95, 0.94), height: 20, width: contentWidth, x: margin, y: cursor - 6 });
    page.drawText(title, { color: ink, font: bold, size: 10, x: margin + 8, y: cursor });
    cursor -= 28;
  };
  type Field = [string, string | null | undefined];
  const row = (fields: Field[], full = false) => {
    const shown = fields.filter(([, value]) => Boolean(value));
    if (shown.length === 0) return;
    shown.forEach(([label, value], i) => {
      const x = margin + i * column;
      const width = full ? contentWidth : column;
      page.drawText(label, { color: ink, font: regular, size: 9, x, y: cursor });
      page.drawText(sanitize(value ?? ""), { color: ink, font: bold, size: label === "Amount" ? 16 : 12, x, y: cursor - 16 });
      page.drawLine({ color: rgb(0.7, 0.7, 0.7), end: { x: x + width - 16, y: cursor - 22 }, start: { x, y: cursor - 22 }, thickness: 0.5 });
    });
    cursor -= 36;
  };

  section("RECEIPT DETAILS");
  row([["Receipt number", input.receiptNumber], ["Issued on", formatLongDate(input.issuedAt)]]);
  section("RECEIVED FROM");
  row([["Resident", input.residentName], ["Room", input.room]]);
  row([["Paid to", input.hostelName]], true);
  section("PAYMENT");
  row([["Amount", formatNPR(input.amount)], ["Period", input.invoicePeriod]]);
  // Stated as dates, never a month key: "paid up until when" is the question.
  if (input.coversFrom && input.coversTo) {
    row([["Covers", `${formatLongDate(input.coversFrom)} to ${formatLongDate(input.coversTo)}`]], true);
  }
  row([["Reference", input.referenceCode], ["Verification code", input.voidedAt ? null : input.certificationCode]]);
  row([["Method", input.method]], true);

  if (input.invoiceLines && input.invoiceLines.length > 1) {
    section("BILL");
    const right = (text: string, font: Font) => {
      page.drawText(sanitize(text), { color: ink, font, size: 10, x: 595.28 - margin - font.widthOfTextAtSize(sanitize(text), 10), y: cursor });
    };
    let total = 0;
    for (const line of input.invoiceLines) {
      total += line.amount;
      write(line.description.length > 72 ? `${line.description.slice(0, 71)}...` : line.description, { size: 10 });
      right(formatNPR(line.amount), regular);
      cursor -= 16;
    }
    page.drawLine({ color: ink, end: { x: 595.28 - margin, y: cursor + 10 }, start: { x: margin, y: cursor + 10 }, thickness: 0.5 });
    cursor -= 4;
    write("Bill total", { bold: true, size: 10 });
    right(formatNPR(total), bold);
    cursor -= 16;
  }

  // A voided receipt still renders — a resident holding one is exactly who needs
  // to be told it no longer stands, and refusing to render it would leave them
  // with a document and no way to learn its status.
  if (input.voidedAt) {
    cursor -= 18;
    write("VOID", { bold: true, color: rgb(0.7, 0.15, 0.15), size: 16 });
    cursor -= 18;
    write(
      `Voided ${formatDate(input.voidedAt)}${input.voidReason ? ` — ${input.voidReason}` : ""}`,
      { color: muted },
    );
  }

  // Below the table, never over it: a stamp that overlaps the amount is the one
  // thing on this page nobody may have to squint at. A voided receipt gets no
  // stamp at all — certifying a document that has been withdrawn is the single
  // most misleading thing this renderer could do.
  if (!input.voidedAt) {
    const top = cursor - 24;
    const height = drawStamp(page, { bold, regular }, input, top);

    // The QR sits beside the stamp and opens the verify page on any phone
    // camera — the check a landlord will actually do.
    if (input.certificationCode) {
      const { toBuffer } = await import("qrcode");
      const qr = await pdf.embedPng(
        await toBuffer(receiptVerifyUrl(input.certificationCode), { margin: 0, width: 240 }),
      );

      page.drawImage(qr, { height, width: height, x: margin, y: top - height });
      cursor = top - height - 22;
      write("Scan the code, or check this receipt at", { color: muted, size: 10 });
      cursor -= 14;
      write(`${PLATFORM_SITE_URL.replace(/^https?:\/\//, "")}/verify-receipt`, {
        bold: true,
        size: 10,
      });
    }
  }

  write(`Issued by ${PLATFORM_NAME} on behalf of ${input.hostelName}.`, {
    color: muted,
    size: 10,
    y: 70,
  });
  write(footerLine("receipt"), { color: muted, size: 10, y: 56 });

  stampSystemDocument(pdf, "RECEIPT");

  return pdf.save();
}

export type StatementRow = {
  dueAmount: number;
  paidAmount: number;
  period: string;
  status: string;
};

export type StatementPdfInput = {
  generatedAt: Date;
  hostelName: string;
  residentName: string;
  rows: StatementRow[];
};

/**
 * The resident's payment history as a PDF — what the "Download Statement" button
 * has been promising since it was built (current §7.12).
 *
 * A statement is not a receipt: it is the whole account, including what is still
 * owed, which is the thing a resident is usually asked to produce — so the
 * balance comes first. Drawn in the receipt's layout through the shared form,
 * which pages a long stay rather than cutting its oldest months.
 */
export async function renderStatementPdf(
  input: StatementPdfInput,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const form = new Form(pdf, page, await loadInk(pdf), 56, "Statement", sanitize(`Issued on behalf of ${input.hostelName}`));
  const billed = input.rows.reduce((sum, entry) => sum + entry.dueAmount, 0);
  const paid = input.rows.reduce((sum, entry) => sum + entry.paidAmount, 0);

  form.section("Statement for");
  form.fields(false, { label: "Resident", value: sanitize(input.residentName) }, { label: "Generated on", value: formatLongDate(input.generatedAt) });
  form.section("Balance");
  form.fields(
    false,
    { big: true, label: "Outstanding", value: formatNPR(Math.max(billed - paid, 0)) },
    { label: "Paid", value: `${formatNPR(paid)} of ${formatNPR(billed)}` },
  );
  form.section("Bills");
  const table = form.openTable(
    { label: "Period", weight: 3 },
    { label: "Billed", right: true, weight: 2 },
    { label: "Paid", right: true, weight: 2 },
    { label: "Status", right: true, weight: 1.6 },
  );
  for (const entry of input.rows) {
    table.row(sanitize(entry.period), formatNPR(entry.dueAmount), formatNPR(entry.paidAmount), sanitize(entry.status));
  }
  table.total("Total", formatNPR(billed), formatNPR(paid), "");
  form.finish(sanitize(`Issued by ${PLATFORM_NAME} on behalf of ${input.hostelName}.`), footerLine("statement"));

  stampSystemDocument(pdf, "STATEMENT");

  return pdf.save();
}

export type BillPdfInput = {
  dueDate: Date | null;
  hostelName: string;
  issuedAt: Date;
  lines: { amount: number; description: string }[];
  /** Left on the resident's earlier bills, and which months. */
  older: number;
  olderLabel: string;
  paid: number;
  referenceCode: string | null;
  residentName: string;
  room: string;
  total: number;
};

/**
 * The bill: what is owed, by when, and for what. Go draws the branded A5 layout
 * (finance/documents.go); this standby keeps the same facts in the shared form.
 */
export async function renderBillPdf(input: BillPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const form = new Form(pdf, page, await loadInk(pdf), 56, "Bill", sanitize(input.hostelName));
  const due = Math.max(input.total - input.paid, 0) + input.older;

  form.fields(false, { label: "Bill No.", value: sanitize(input.referenceCode ?? "-") }, { label: "Billed on", value: formatLongDate(input.issuedAt) });
  form.fields(false, { label: "Billed to", value: sanitize(input.residentName) }, { label: "Pay by", value: input.dueDate ? formatLongDate(input.dueDate) : "-" });
  if (input.room) form.fields(true, { label: "Room", value: sanitize(input.room) });
  const table = form.openTable({ label: "Item", weight: 5 }, { label: "Amount", right: true, weight: 2 });
  for (const line of input.lines) table.row(sanitize(line.description), formatNPR(line.amount));
  if (input.older > 0) table.row(sanitize(`Left from older months (${input.olderLabel})`), formatNPR(input.older));
  table.total("Total due", formatNPR(due));
  form.fields(false, { label: "Paid so far", value: formatNPR(input.paid) }, { label: "Status", value: due === 0 ? "PAID" : input.paid > 0 ? "PART PAID" : "UNPAID" });
  form.finish("Computer-generated bill. Not a proof-of-payment upload.", sanitize(`Issued by ${PLATFORM_NAME} on behalf of ${input.hostelName}.`));

  // Refused as evidence the way a statement is: it shows what is owed, not a payment.
  stampSystemDocument(pdf, "STATEMENT");

  return pdf.save();
}
