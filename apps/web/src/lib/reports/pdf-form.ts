import { rgb, type PDFDocument, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import type { Ink } from "@/modules/billing/documents/layout";

/**
 * The receipt's look (finance/receipt-pdf.ts), shared by every other document a
 * user downloads: statements, reports, exports. A form walks down the page in
 * the receipt's layout — wordmark, title flush right, strong rule, shaded
 * section bands, label-over-value fields, ruled tables — and breaks pages
 * itself, repeating a short head on each new one.
 *
 * Go twin: server/internal/platform/pdf/form.go. Same numbers, same output.
 */

export const FORM_INK = rgb(0, 0, 0);
export const FORM_BRAND = rgb(0.04, 0.54, 0.29);
export const BAND_FILL = rgb(0.93, 0.95, 0.94);
const FIELD_RULE = rgb(0.7, 0.7, 0.7);
export const ROW_RULE = rgb(0.85, 0.85, 0.85);

const TOP = 56.89; // the receipt's first baseline, 785 on A4, from the top
const BOTTOM = 96; // body stops here; finish()'s footer sits below
const ROW = 16;
const SIZE = 9;

export type FormField = { big?: boolean; label: string; value: string };
export type FormColumn = { label: string; right?: boolean; weight: number };

export function fit(text: string, width: number, font: PDFFont, size: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let chars = Array.from(text);
  while (chars.length > 1 && font.widthOfTextAtSize(`${chars.join("")}...`, size) > width) chars = chars.slice(0, -1);
  return `${chars.join("").replace(/ +$/, "")}...`;
}

function write(page: PDFPage, text: string, x: number, y: number, font: PDFFont, size: number, color: RGB = FORM_INK) {
  page.drawText(text, { color, font, size, x, y });
}

function line(page: PDFPage, x1: number, y1: number, x2: number, y2: number, thickness: number, color: RGB) {
  page.drawLine({ color, end: { x: x2, y: y2 }, start: { x: x1, y: y1 }, thickness });
}

function wordmark(page: PDFPage, ink: Ink, x: number, y: number, size: number, width: number) {
  if (ink.brand?.name) {
    write(page, fit(ink.brand.name, width, ink.bold, size), x, y, ink.bold, size, ink.brand.accent);
    return;
  }
  write(page, "Hostel", x, y, ink.bold, size);
  write(page, "Palika", x + ink.bold.widthOfTextAtSize("Hostel", size), y, ink.bold, size, FORM_BRAND);
}

const LOGO = 42;

/**
 * The top of a document's first page: the platform's wordmark — or, with Custom
 * Branding on, the hostel's logo and name in its colour — the title flush
 * right, the subtitle under it, over a strong rule. Returns the y below it.
 */
export function letterhead(page: PDFPage, ink: Ink, left: number, right: number, title: string, subtitle: string): number {
  const top = page.getHeight() - TOP;
  const titleWidth = ink.bold.widthOfTextAtSize(title, 10);
  const { brand } = ink;
  let x = left;

  if (brand?.logo) {
    const { height, width } = brand.logo.scaleToFit(LOGO, LOGO);

    page.drawImage(brand.logo, { height, width, x: left + (LOGO - width) / 2, y: top - 28 + (LOGO - height) / 2 });
    x = left + LOGO + 12;
  }
  // A logo with no name typed stands alone: the platform's wordmark beside it would be wrong.
  if (!brand?.logo || brand.name) wordmark(page, ink, x, top, 20, right - titleWidth - 16 - x);
  write(page, title, right - titleWidth, top + 4, ink.bold, 10);
  if (subtitle && subtitle !== brand?.name) write(page, fit(subtitle, right - x, ink.regular, 12), x, top - 20, ink.regular, 12);
  line(page, left, top - 42, right, top - 42, 1.5, brand?.accent ?? FORM_INK);

  return top - 68;
}

/** The short head on a document's later pages; returns the y below it. */
export function runningHead(page: PDFPage, ink: Ink, left: number, right: number, title: string): number {
  const upper = title.toUpperCase();
  const top = page.getHeight() - TOP + 6;
  const upperWidth = ink.bold.widthOfTextAtSize(upper, 8);
  wordmark(page, ink, left, top, 11, right - upperWidth - 16 - left);
  write(page, upper, right - upperWidth, top, ink.bold, 8);
  line(page, left, top - 10, right, top - 10, 0.8, ink.brand?.accent ?? FORM_INK);
  return top - 34;
}

/** A section's shaded band at baseline y, with an optional note flush right. */
export function band(page: PDFPage, ink: Ink, left: number, right: number, y: number, title: string, note = "") {
  page.drawRectangle({ color: BAND_FILL, height: 20, width: right - left, x: left, y: y - 6 });
  write(page, title.toUpperCase(), left + 8, y, ink.bold, 10);
  if (note) {
    const shown = fit(note, (right - left) / 2, ink.regular, 8);
    write(page, shown, right - 8 - ink.regular.widthOfTextAtSize(shown, 8), y, ink.regular, 8);
  }
}

export class Form {
  y: number;
  readonly left: number;
  readonly right: number;
  private readonly pages: PDFPage[];
  private readonly title: string;
  private bodyTop: number;
  private table: FormTable | null = null;

  /**
   * Draws the letterhead on `page`, the form's first page — or, `continued`,
   * only the short head, for a document whose first pages were drawn another way.
   */
  constructor(
    readonly pdf: PDFDocument,
    page: PDFPage,
    readonly ink: Ink,
    margin: number,
    title: string,
    subtitle: string,
    continued = false,
  ) {
    this.pages = [page];
    this.left = margin;
    this.right = page.getWidth() - margin;
    this.title = title.toUpperCase();
    if (continued) {
      this.y = runningHead(page, ink, this.left, this.right, this.title);
      this.bodyTop = this.y;
      return;
    }
    this.y = letterhead(page, ink, this.left, this.right, this.title, subtitle);
    this.bodyTop = this.y;
  }

  get page(): PDFPage {
    return this.pages[this.pages.length - 1]!;
  }

  get width(): number {
    return this.right - this.left;
  }

  /** Starts a new page when h points will not fit; an open table's head repeats. */
  need(h: number) {
    if (this.y - h >= BOTTOM) return;
    const previous = this.page;
    this.pages.push(this.pdf.addPage([previous.getWidth(), previous.getHeight()]));
    this.y = runningHead(this.page, this.ink, this.left, this.right, this.title);
    this.bodyTop = this.y;
    this.table?.head();
  }

  section(title: string) {
    this.table = null;
    if (this.y < this.bodyTop) this.y -= 10;
    this.need(28 + 40);
    band(this.page, this.ink, this.left, this.right, this.y, title);
    this.y -= 28;
  }

  /** One row of label-over-value fields, two to a row; `full` gives one field the width. Empty values are left out. */
  fields(full: boolean, ...fields: FormField[]) {
    const shown = fields.filter((field) => field.value !== "");
    if (shown.length === 0) return;
    this.need(36);
    const column = full ? this.width : this.width / 2;
    shown.forEach((field, i) => {
      const left = this.left + i * column;
      const size = field.big ? 16 : 12;
      write(this.page, field.label, left, this.y, this.ink.regular, 9);
      write(this.page, fit(field.value, column - 16, this.ink.bold, size), left, this.y - 16, this.ink.bold, size);
      line(this.page, left, this.y - 22, left + column - 16, this.y - 22, 0.5, FIELD_RULE);
    });
    this.y -= 36;
  }

  note(text: string) {
    this.need(ROW);
    write(this.page, fit(text, this.width, this.ink.regular, SIZE), this.left, this.y, this.ink.regular, SIZE);
    this.y -= ROW;
  }

  gap(points: number) {
    this.y -= points;
  }

  /** Opens a ruled table under the current section and draws its head. */
  openTable(...columns: FormColumn[]): FormTable {
    this.need(ROW * 3);
    this.table = new FormTable(this, columns);
    this.table.head();
    return this.table;
  }

  /** The footer on every page the form drew: lines bottom left, page number when there is more than one. */
  finish(...lines: string[]) {
    // Under a hostel's own name, the foot is where the platform is named.
    if (this.ink.brand && !lines.some((text) => text.includes(PLATFORM_NAME))) {
      lines.push(`Issued by ${PLATFORM_NAME}${this.ink.brand.name ? ` on behalf of ${this.ink.brand.name}` : ""}.`);
    }
    const count = this.pages.length;
    this.pages.forEach((page, n) => {
      lines.forEach((text, i) => {
        write(page, fit(text, this.width - 70, this.ink.regular, SIZE), this.left, 56 + 14 * (lines.length - 1 - i), this.ink.regular, SIZE);
      });
      if (count > 1) {
        const label = `Page ${n + 1} of ${count}`;
        write(page, label, this.right - this.ink.regular.widthOfTextAtSize(label, SIZE), 56, this.ink.regular, SIZE);
      }
    });
  }
}

export class FormTable {
  private readonly lefts: number[] = [];
  private readonly rights: number[] = [];

  constructor(
    private readonly form: Form,
    private readonly columns: FormColumn[],
  ) {
    const total = columns.reduce((sum, column) => sum + column.weight, 0);
    let x = form.left;
    for (const column of columns) {
      this.lefts.push(x);
      x += (column.weight / total) * form.width;
      this.rights.push(x);
    }
  }

  head() {
    const f = this.form;
    this.cells(this.columns.map((column) => column.label), f.ink.bold);
    line(f.page, f.left, f.y - 5, f.right, f.y - 5, 0.8, FORM_INK);
    f.y -= ROW + 2;
  }

  private cells(cells: string[], font: PDFFont) {
    const f = this.form;
    const last = this.columns.length - 1;
    cells.forEach((cell, i) => {
      const column = this.columns[i];
      if (!column || cell === "") return;
      const pad = i === 0 ? 0 : 4;
      let width = this.rights[i]! - this.lefts[i]! - pad - 4;
      if (column.right) width -= 8;
      if (i === last) width += 4;
      // A figure is never cut short: it may use the gap before it instead.
      const text = column.right ? cell : fit(cell, width, font, SIZE);
      if (column.right) {
        const edge = i === last ? this.rights[i]! : this.rights[i]! - 12;
        write(f.page, text, edge - font.widthOfTextAtSize(text, SIZE), f.y, font, SIZE);
      } else {
        write(f.page, text, this.lefts[i]! + pad, f.y, font, SIZE);
      }
    });
  }

  row(...cells: string[]) {
    const f = this.form;
    f.need(ROW);
    this.cells(cells, f.ink.regular);
    line(f.page, f.left, f.y - 5, f.right, f.y - 5, 0.5, ROW_RULE);
    f.y -= ROW;
  }

  /** A bold row under a strong rule. */
  total(...cells: string[]) {
    const f = this.form;
    f.need(ROW + 4);
    line(f.page, f.left, f.y + ROW - 5, f.right, f.y + ROW - 5, 0.8, FORM_INK);
    this.cells(cells, f.ink.bold);
    f.y -= ROW + 4;
  }
}
