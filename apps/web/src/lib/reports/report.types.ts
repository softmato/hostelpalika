export type ReportExport = {
  /** `count`: a whole number of rupees or things — the PDF groups its digits, a spreadsheet gets it bare. */
  columns: Array<{ count?: boolean; key: string; label: string }>;
  filenamePrefix: string;
  /** What the rows cover — "Last 6 months". Absent on a snapshot. */
  period?: string;
  rows: Array<Record<string, unknown>>;
};
