/** The cells and rows are shared with the app: `packages/shared/src/calendar/csv.ts`. */
export { csvCell, exportCellText, toCsv } from "@hostel/shared/calendar/csv";

/** Content-Disposition-safe filename: `questioncall-2026-08-01.csv`. */
export function csvFilename(prefix: string, date = new Date()) {
  return `${prefix}-${date.toISOString().slice(0, 10)}.csv`;
}

export function csvResponse(body: string, filename: string) {
  return new Response(body, {
    headers: {
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="${filename}"`,
      "content-type": "text/csv; charset=utf-8",
    },
    status: 200,
  });
}
