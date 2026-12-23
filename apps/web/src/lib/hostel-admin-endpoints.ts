import { MAX_PAGE_SIZE } from "@/lib/pagination";

/**
 * Hostel admin (tenant) read endpoints.
 *
 * Same reasoning as `platformEndpoints`: cached reads are keyed by url, so a
 * literal typed slightly differently in two places silently becomes a second
 * cache entry — and an invalidation that misses. Naming them once keeps pages
 * and their post-mutation invalidations pointing at the same key.
 */

/**
 * Explicit full page for screens that have not been given a pager yet.
 *
 * List endpoints default to 20 rows per page (API.md §1.4). A screen that
 * renders the rows but has no page control would therefore show 20 and give the
 * user no way to reach the rest — worse than the old behaviour, which at least
 * showed 100. Asking for the maximum keeps those screens exactly as they were
 * until each one gets a `ListPager`.
 *
 * **Grep for `FULL_PAGE` to find the screens still owing a pager** — the goal is
 * that every use of this disappears. Tracked in TODO.md B1.
 */
export const FULL_PAGE = `pageSize=${MAX_PAGE_SIZE}`;

function withFullPage(url: string) {
  return `${url}${url.includes("?") ? "&" : "?"}${FULL_PAGE}`;
}
export const hostelAdminEndpoints = {
  complaints: (filters?: { category?: string; status?: string }) => {
    const params = new URLSearchParams();

    if (filters?.status) params.set("status", filters.status);
    if (filters?.category) params.set("category", filters.category);

    return withFullPage(
      params.size > 0
        ? `/api/v1/hostel-admin/complaints?${params.toString()}`
        : "/api/v1/hostel-admin/complaints",
    );
  },
  /** Prefix form for `useInvalidateResources` — drops every filter combination. */
  complaintsAll: "/api/v1/hostel-admin/complaints*",
  complaintsReport: "/api/v1/hostel-admin/reports/complaints",
  /** The roster. `cookPortal` remains the master switch and the legacy read. */
  cooks: "/api/v1/hostel-admin/cooks",
  cookPortal: "/api/v1/hostel-admin/cook-portal",
  /** The rate card, full history newest first. Never edited — only succeeded. */
  feeSchedules: "/api/v1/hostel-admin/finance/fee-schedules",
  /** Voided bills and waived fines, newest first. */
  corrections: "/api/v1/hostel-admin/finance/corrections",
  /** Months at reduced rent — the festival discount, on top of the card above. */
  rentConcessions: "/api/v1/hostel-admin/finance/rent-concessions",
  dashboardReport: "/api/v1/hostel-admin/reports/dashboard",
  foodRoutine: "/api/v1/hostel-admin/food/routine",
  foodPhotos: "/api/v1/hostel-admin/food/photos",
  inquiries: withFullPage("/api/v1/hostel-admin/inquiries"),
  maintenanceReport: "/api/v1/hostel-admin/reports/maintenance",
  maintenanceRequests: "/api/v1/hostel-admin/maintenance/requests",
  /** The least a provider may charge to come out, by kind of work. */
  maintenanceSettings: "/api/v1/hostel-admin/maintenance/settings",
  moveEvents: "/api/v1/hostel-admin/move-events",
  nightStatus: withFullPage("/api/v1/hostel-admin/night-status"),
  notices: withFullPage("/api/v1/hostel-admin/notices"),
  /** Push notices: now, later, daily or weekly sends to residents. */
  noticePushes: "/api/v1/hostel-admin/notice-pushes",
  noticePush: (id: string) => `/api/v1/hostel-admin/notice-pushes/${id}`,
  /** One row per resident for a period, billed or not. Reads never bill. */
  paymentsMatrix: (month: string) =>
    `/api/v1/hostel-admin/finance/invoices?period=${month}`,
  /** Prefix form for `useInvalidateResources` — drops every month. */
  paymentsMatrixAll: "/api/v1/hostel-admin/finance/invoices*",
  /** Lifetime totals, per-month counts, and the earliest month to offer. */
  paymentPeriods: "/api/v1/hostel-admin/finance/invoices/periods",
  /** The review queue: resident claims awaiting a decision. */
  paymentClaims: "/api/v1/hostel-admin/finance/events",
  paymentClaimApprove: (eventId: string) =>
    `/api/v1/hostel-admin/finance/events/${eventId}/approve`,
  paymentClaimReject: (eventId: string) =>
    `/api/v1/hostel-admin/finance/events/${eventId}/reject`,
  /** Templated "we could not find this payment" message — decides nothing. */
  paymentClaimAsk: (eventId: string) =>
    `/api/v1/hostel-admin/finance/events/${eventId}/ask-resident`,
  /** Points orphan money at an invoice the owner picked (target §7 Tier D). */
  paymentEventAssign: (eventId: string) =>
    `/api/v1/hostel-admin/finance/events/${eventId}/assign`,
  /** One resident's month-by-month history, from move-in to now. */
  residentLedger: (residentId: string) =>
    `/api/v1/hostel-admin/finance/residents/${residentId}/ledger`,
  /** Statement uploads, newest first; POST reads one (target §6.4). */
  statements: "/api/v1/hostel-admin/finance/statements",
  /** The three buckets of one import. */
  statement: (importId: string) =>
    `/api/v1/hostel-admin/finance/statements/${importId}`,
  /** `Approve all` — the server re-derives which rows qualify, never the client. */
  statementApproveMatched: (importId: string) =>
    `/api/v1/hostel-admin/finance/statements/${importId}/approve-matched`,
  /** Issues a period's invoices. Amounts come from the fee schedule, never the caller. */
  billingRuns: "/api/v1/hostel-admin/finance/billing-runs",
  /** How this hostel takes money — the source for the resident pay screen. */
  paymentProfile: "/api/v1/hostel-admin/finance/payment-profile",
  /** Per-provider online checkout setup. Separate from the profile: it carries keys. */
  paymentGateways: "/api/v1/hostel-admin/finance/payment-gateways",
  paymentsReport: "/api/v1/hostel-admin/reports/payments",
  /** The owner's own page that links to its public listing, and its last check. */
  backlink: "/api/v1/hostel-admin/backlink",
  profile: "/api/v1/hostel-admin/profile",
  /** `near` disambiguates a bare place name with the hostel's saved locality. */
  profileGeocode: (query: string, near?: string) =>
    `/api/v1/hostel-admin/profile/geocode?q=${encodeURIComponent(query)}` +
    (near ? `&near=${encodeURIComponent(near)}` : ""),
  /** Reverse direction — what address the pin sits on. */
  profileReverseGeocode: (lat: number, lng: number) =>
    `/api/v1/hostel-admin/profile/geocode?lat=${lat}&lng=${lng}`,
  referrals: withFullPage("/api/v1/hostel-admin/referrals"),
  reportsOverview: (month?: string) =>
    month
      ? `/api/v1/hostel-admin/reports/overview?month=${month}`
      : "/api/v1/hostel-admin/reports/overview",
  /** Prefix form for `useInvalidateResources` — drops every month. */
  reportsOverviewAll: "/api/v1/hostel-admin/reports/overview*",
  residentContacts: (residentId: string) =>
    `/api/v1/hostel-admin/residents/${residentId}/contacts`,
  residentFees: "/api/v1/hostel-admin/residents/fees",
  residents: "/api/v1/hostel-admin/residents",
  roomTypes: "/api/v1/hostel-admin/room-types",
  serviceProviders: withFullPage("/api/v1/hostel-admin/service-providers"),
  sosAlerts: withFullPage("/api/v1/hostel-admin/sos-alerts"),
  /*
   * The ledger, not the month matrix. `/finance/invoices` answers "who has not
   * paid this month" and keys its rows under `rows`; this one answers "what has
   * this hostel ever billed" and is what the Transactions screen reads.
   */
  transactions: "/api/v1/hostel-admin/finance/invoices/ledger",
  wardens: "/api/v1/hostel-admin/wardens",
} as const;
