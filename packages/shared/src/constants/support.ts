/**
 * The Support page's hostel filters, web and app. Every key but `all` is a
 * `stage` of `GET /platform/hostels` and a count in its answer; the page opens
 * on the first.
 */
export const SUPPORT_FILTERS = [
  { key: "live", label: "Active" },
  { key: "suspended", label: "Suspended" },
  { key: "pending", label: "Pending approval" },
  { key: "owner", label: "Draft" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All" },
] as const;

export type SupportFilter = (typeof SUPPORT_FILTERS)[number]["key"];

/** The server's `stage` for a filter; `all` sends none. */
export const supportStage = (filter: SupportFilter) => (filter === "all" ? undefined : filter);
