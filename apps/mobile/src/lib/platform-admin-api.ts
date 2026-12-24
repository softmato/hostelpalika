import { REALTIME_TOPIC } from "@/constants/topics";
import type { AdminModeration, AdminModerationFilter } from "@/lib/admin-api";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import type { HostelPlan } from "@/lib/plan-standing";
import { defineQuery } from "@/lib/query-cache";
import type { StoreOrder, StoreOrderStatus } from "@/lib/store-api";

/**
 * The superadmin's day-to-day work in the app — hostels, people and money —
 * on exactly the routes the web's platform pages call (`platform-endpoints.ts`,
 * `platform-hostels-page.tsx`, `platform-subscription-claims.tsx`,
 * `platform-store-orders-page.tsx`). The server's System area is
 * `platform-api.ts`.
 */

export const get = async <T>(path: string) => unwrap(await api.get<ApiEnvelope<T>>(path));
export const send = async <T>(method: "delete" | "patch" | "post" | "put", path: string, body?: unknown) =>
  unwrap(await api[method]<ApiEnvelope<T>>(path, body as never));

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                  */
/* -------------------------------------------------------------------------- */

export type PlatformDashboard = {
  activeResidents: number;
  complaints: number;
  inquiries: number;
  openListingFlags: number;
  outstandingPayments: number;
  pendingApprovals: number;
  platformPayments: number;
  reviews: number;
  serviceProviders: number;
  totalHostels: number;
  windowDays: number;
};

export const getPlatformDashboard = () => get<PlatformDashboard>("/platform/reports/dashboard");

/* -------------------------------------------------------------------------- */
/* Hostels                                                                    */
/* -------------------------------------------------------------------------- */

export type PlatformHostel = {
  applicationStatus?: string;
  archiveReason?: string;
  branchOf?: { id: string; name: string } | null;
  capacitySummary?: { totalBeds?: number; totalRooms?: number; vacantBeds?: number };
  contact?: { email?: string; phone?: string };
  createdAt?: string;
  hostelCode?: string;
  hostelType: string;
  id: string;
  isArchived?: boolean;
  isDemoData?: boolean;
  kyc?: { note: string | null; status: string; submittedAt: string | null } | null;
  location: { address?: string; area: string; city?: string; province?: string };
  name: string;
  owner?: { email: string; name: string; phone: string } | null;
  panNumber?: string | null;
  photos: { url?: string }[];
  portals?: { accounts: number; lastOpenedAt: string | null; opened: number; role: string }[];
  pricing?: { monthlyRentMax?: number; monthlyRentMin?: number };
  purgeScheduledAt?: string | null;
  slug: string;
  status: string;
  submittedAt?: string | null;
  suspension?: { graceEndsAt: string; reason: string; stage: "PRE_SUSPENSION" | "SUSPENDED"; startedAt: string } | null;
  verificationStatus: string;
};

type Contact = { email: string; id: string; name: string; phone: string; registeredAt: string | null; role: string } | null;

export type PlatformHostelDetail = {
  applicant: Contact;
  application: {
    id: string;
    infoRequestNote: string;
    rejectionReason: string;
    requestedDocuments: { documentType: string; note: string }[];
    status: string;
    submittedAt: string | null;
  } | null;
  documents: {
    createdAt: string | null;
    documentType: string;
    fileAssetId: string | null;
    fileUrl: string;
    id: string;
    rejectionReason: string;
    status: string;
  }[];
  hostel: PlatformHostel;
  owner: Contact;
  submitter: Contact;
};

export type PlatformHostelBilling = {
  plan: { amountDue: number; amountPaid: number; cycleLabel: string | null; planName?: string; status?: string } | null;
};

type HostelPage = { hostels: PlatformHostel[]; pagination: { total: number } };

/** The live queue and the archived one are separate reads (web `hostelsArchived`). */
export const listPlatformHostels = async (archived = false) =>
  (await get<HostelPage>(`/platform/hostels?pageSize=100${archived ? "&archived=only" : ""}`)).hostels;

/** `live` and `suspended` are the Support page's: a suspended hostel is never live. */
export type HostelStage = "approved" | "live" | "owner" | "pending" | "rejected" | "suspended";

export type HostelPlanTab = "active" | "attention" | "free" | "none" | "suspended";

export type HostelListQuery = {
  archived?: boolean;
  /** Subscriptions: approved, published or suspended main hostels only. */
  billable?: boolean;
  city?: string;
  page?: number;
  /** A Subscriptions tab; read only with `billable`. */
  plan?: HostelPlanTab;
  search?: string;
  stage?: HostelStage;
};

/**
 * Hostel Approvals, read on the server (`platform-hostel-list.ts` / Go
 * `platform_list.go`): stage, search and city narrow the rows; `counts` ignore
 * them, so the tabs stay put while the reviewer narrows; `cities` feeds the
 * city chips. Paged — the list no longer stops at the first 100 hostels.
 */
export type HostelListPage = {
  /** Absent from a server older than the 2026-12-11 list params. */
  cities?: string[];
  counts?: Record<"all" | HostelStage, number>;
  hostels: PlatformHostel[];
  pagination: { hasMore: boolean; page: number; total: number };
  /** With `billable` only. */
  plans?: Record<"expiring" | HostelPlanTab, number> | null;
};

export const HOSTEL_LIST_PAGE_SIZE = 30;

export function getPlatformHostelList({ archived, billable, city, page = 1, plan, search, stage }: HostelListQuery) {
  const query = new URLSearchParams({ page: String(page), pageSize: String(HOSTEL_LIST_PAGE_SIZE) });
  if (archived) query.set("archived", "only");
  if (stage && !archived) query.set("stage", stage);
  if (search) query.set("search", search);
  if (city) query.set("city", city);
  if (billable) query.set("billable", "true");
  if (billable && plan) query.set("plan", plan);
  return get<HostelListPage>(`/platform/hostels?${query.toString()}`);
}

export const getPlatformHostel = (id: string) => get<PlatformHostelDetail>(`/platform/hostels/${id}`);
export const getPlatformHostelBilling = (id: string) => get<PlatformHostelBilling>(`/platform/hostels/${id}/billing`);

export type HostelAction = "approve" | "archive" | "publish" | "reject" | "request-documents" | "restore" | "unpublish";

/** Web `actionsForHostel`: only the moves valid from the hostel's current status. */
export function hostelActions(hostel: PlatformHostel): HostelAction[] {
  if (hostel.isArchived) return ["restore"];
  const review: HostelAction[] =
    hostel.status === "DRAFT" || hostel.status === "PENDING_APPROVAL"
      ? ["approve", "request-documents", "reject"]
      : hostel.status === "APPROVED"
        ? ["publish", "reject"]
        : hostel.status === "PUBLISHED"
          ? ["unpublish"]
          : hostel.status === "REJECTED"
            ? ["approve", "request-documents"]
            : [];
  return [...review, "archive"];
}

/** Every action is a PATCH on its own door; reject/unpublish/archive need a reason. */
export const runHostelAction = (id: string, action: HostelAction, body: Record<string, unknown> = {}) =>
  send<unknown>("patch", `/platform/hostels/${id}/${action}`, body);

export const suspendHostel = (id: string) => send<unknown>("patch", `/platform/hostels/${id}/suspend`, { reason: "PLAN_PAYMENT" });
export const liftHostelSuspension = (id: string) => send<unknown>("delete", `/platform/hostels/${id}/suspend`);

export const hostelStatusTone = (status: string) =>
  (({ APPROVED: "info", DRAFT: "neutral", PENDING_APPROVAL: "warning", PUBLISHED: "success", REJECTED: "danger", SUSPENDED: "danger" }) as const)[
    status as "DRAFT"
  ] ?? "neutral";

export const statusLabel = (status: string) => status.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/* -------------------------------------------------------------------------- */
/* People                                                                     */
/* -------------------------------------------------------------------------- */

export type PlatformPerson = {
  activationStatus: string;
  createdAt: string | null;
  email: string;
  emergencyContact: { name: string; phone: string; relation: string } | null;
  feeMonth: string;
  feeStatus: string;
  guardian: { name: string; phone: string; relation: string } | null;
  hostelCount: number;
  hostelName: string;
  id: string;
  isDemoData: boolean;
  lastLoginAt: string | null;
  moveInDate: string | null;
  name: string;
  nightStatus: string;
  phone: string;
  residentStatus: string;
  role: string;
  stayType: string;
  status: string;
};

export type PlatformDirectory = { people: PlatformPerson[]; roleCounts: Record<string, number>; total: number };

export const getPlatformDirectory = () => get<PlatformDirectory>("/platform/users");

/** Superadmin only. Blocking signs them out everywhere and refuses every sign-in. */
export const setUserBlocked = (id: string, blocked: boolean) =>
  send<{ user: { id: string; status: string } }>(blocked ? "patch" : "delete", `/platform/users/${id}/block`);

/* -------------------------------------------------------------------------- */
/* Plan billing                                                               */
/* -------------------------------------------------------------------------- */

export type PlanInvoiceRow = {
  amount: number;
  cycle: string;
  dueAt: string | null;
  hostelId: string;
  hostelName: string;
  invoiceNumber: string;
  issuedAt: string | null;
  outstanding: number;
  paid: number;
  planName: string;
  printedNumber: string;
  status: string;
};

export type PlanPaymentRow = {
  amount: number;
  hostelId: string;
  hostelName: string;
  invoiceNumber: string;
  method: string;
  paidAt: string | null;
  provider: string | null;
  receiptNumber: string | null;
  status: string;
};

export type PlanLedger = {
  invoices: PlanInvoiceRow[];
  payments: PlanPaymentRow[];
  totals: { activePlans: number; billed: number; collected: number; outstanding: number };
};

export const getPlanLedger = () => get<PlanLedger>("/platform/subscriptions");

export type PlanClaim = {
  amount: number;
  claimedAt: string | null;
  hostelId: string;
  hostelName: string;
  id: string;
  invoiceNumber: string;
  note: string | null;
  planName: string;
  proofAssetId: string | null;
  reference: string | null;
};

export const listPlanClaims = async () => (await get<{ claims: PlanClaim[] }>("/platform/subscriptions/claims")).claims;

/** Confirming records the payment, issues the receipt and clears the due. */
export const reviewPlanClaim = (id: string, approve: boolean, note?: string) =>
  send<unknown>("post", `/platform/subscriptions/claims/${id}/review`, { approve, note: note?.trim() || undefined });

export type FieldCash = {
  amount: number;
  collectedAt: string;
  collectedBy: string;
  hostelName: string;
  id: string;
  invoiceNumber: string;
  planName: string;
  reference: string | null;
  transactionNo: string | null;
};

export const listFieldCash = async () => (await get<{ cash: FieldCash[] }>("/platform/subscriptions/cash")).cash;

export const checkFieldCash = (id: string) => send<{ result: unknown }>("post", `/platform/subscriptions/cash/${id}/check`, {});

/* -------------------------------------------------------------------------- */
/* Supply store orders                                                        */
/* -------------------------------------------------------------------------- */

export type PlatformStoreOrder = StoreOrder & { hostelName: string };
export type PlatformStoreOrders = {
  orders: PlatformStoreOrder[];
  summary: { deliveredRevenue: number; open: number; total: number };
};

export const listPlatformStoreOrders = (status: "all" | "open") =>
  get<PlatformStoreOrders>(`/platform/store/orders?status=${status}&pageSize=100`);

/** `storeOrderStatusSchema`: the moves a platform admin makes on an order. */
export const NEXT_ORDER_STATUS: Partial<Record<StoreOrderStatus, StoreOrderStatus>> = {
  CONFIRMED: "PACKED",
  PACKED: "SHIPPED",
  PLACED: "CONFIRMED",
  SHIPPED: "DELIVERED",
};

export const setStoreOrderStatus = (id: string, status: StoreOrderStatus, note?: string) =>
  send<unknown>("patch", `/platform/store/orders/${id}/status`, { note: note?.trim() || undefined, status });

/* -------------------------------------------------------------------------- */
/* Moderation                                                                 */
/* -------------------------------------------------------------------------- */

/** Every space's reported posts — the same shape as the hostel admin's queue. */
export const platformModerationQuery = (filter: AdminModerationFilter) =>
  defineQuery(`platform:moderation:${filter}`, [REALTIME_TOPIC.COMMUNITY], () =>
    get<AdminModeration>(`/platform/community?filter=${filter}&pageSize=100`),
  );

export const hidePlatformPost = async (postId: string, reason: string) => {
  await api.patch(`/platform/community/${postId}/hide`, { reason });
};

export const clearPlatformPost = async (postId: string, reason: string) => {
  await api.delete(`/platform/community/${postId}/hide`, { data: { reason } });
};

export type ListingFlag = {
  createdAt?: string;
  hostelId: string;
  id: string;
  matchedHostelIds: string[];
  reason: string;
  resolutionNote: string;
  resolvedAt?: string;
  riskLevel: "HIGH" | "LOW" | "MEDIUM";
  signals: string[];
  status: "DISMISSED" | "OPEN" | "RESOLVED";
};

export const listListingFlags = async (status: "OPEN" | "RESOLVED" | "DISMISSED") =>
  (await get<{ flags: ListingFlag[] }>(`/platform/listing-flags?status=${status}&pageSize=100`)).flags;

export const resolveListingFlag = (id: string, status: "DISMISSED" | "RESOLVED", resolutionNote: string) =>
  send<unknown>("patch", `/platform/listing-flags/${id}/resolve`, { resolutionNote: resolutionNote.trim(), status });

/* -------------------------------------------------------------------------- */
/* Push                                                                       */
/* -------------------------------------------------------------------------- */

export const PUSH_AUDIENCES = ["EVERYONE", "HOSTEL_STAFF", "RESIDENTS", "GUARDIANS"] as const;
export type PushAudience = (typeof PUSH_AUDIENCES)[number];

export type PushSent = {
  audience: string;
  body: string;
  devices: number;
  id: string;
  recipients: number;
  scheduled: boolean;
  sentAt: string;
  title: string;
  urgency: string;
};

export type PushSchedule = {
  audience: string;
  automatic: string | null;
  body: string;
  id: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  repeat: string;
  runCount: number;
  status: string;
  time: string;
  title: string;
  weekdays: number[];
};

export type PlatformPushes = { automatic: PushSchedule[]; pushes: PushSent[]; schedules: PushSchedule[] };

export const listPlatformPushes = () => get<PlatformPushes>("/platform/push");

/** `platformPushSchema`: NOW sends in this request; ONCE/DAILY/WEEKLY go to the cron. */
export const sendPlatformPush = (input: {
  audience: PushAudience;
  body: string;
  date?: string;
  repeat: "DAILY" | "NOW" | "ONCE" | "WEEKLY";
  time?: string;
  title: string;
  urgency: "NORMAL" | "URGENT";
  weekdays?: number[];
}) => send<unknown>("post", "/platform/push", input);

export const updatePushSchedule = (id: string, action: "CANCEL" | "PAUSE" | "RESUME") =>
  send<unknown>("patch", `/platform/push/schedules/${id}`, { action });

/* -------------------------------------------------------------------------- */
/* Website config: feature flags + the site-wide announcement bar             */
/* -------------------------------------------------------------------------- */

export type FeatureFlags = { compare: boolean; inquiries: boolean; publicRegistration: boolean; reviews: boolean; serviceProviderSignup: boolean };
export type Announcement = { enabled: boolean; link: string; linkLabel: string; message: string; tone: "info" | "success" | "warning" };

export const getSiteFlags = async () => {
  const { config } = await get<{ config: { announcement?: Announcement; features?: FeatureFlags } }>("/platform/site-config");
  return { announcement: config.announcement, features: config.features };
};

/** A section is replaced whole (`siteConfigSectionSchemas[section]`). */
export const saveSiteSection = (section: "announcement" | "features", value: Announcement | FeatureFlags) =>
  send<unknown>("put", `/platform/site-config/${section}`, value);

/* -------------------------------------------------------------------------- */
/* Bookings: screenshots to check, refunds and payouts to send (superadmin)  */
/* -------------------------------------------------------------------------- */

export type BookingPaymentToCheck = {
  amount: number;
  bookingCode: string;
  bookingId: string;
  checkBy: string;
  guest: { email: string; name: string; phone: string };
  hostelName: string;
  id: string;
  note: string | null;
  proofAssetId: string;
  reference: string | null;
  roomType: string;
  submittedAt: string;
};

export type BookingTransfer = {
  amount: number;
  blocked: "NO_PAYOUT_ACCOUNT" | "PAYOUT_ACCOUNT_NOT_VERIFIED" | null;
  bookingCode: string;
  destination: { bankName: string; holderName: string; maskedNumber: string; methodLabel: string } | null;
  dueSince: string | null;
  guestName: string;
  hostelName: string;
  id: string;
  kind: "PAYOUT" | "REFUND";
  roomType: string;
};

export type RevealedAccount = { bankName: string; branch: string; holderName: string; methodLabel: string; number: string };

export const listBookingPayments = async () => (await get<{ payments: BookingPaymentToCheck[] }>("/platform/bookings/payments")).payments;

/** `{ approve: false, note }` — the note is what the person reads. */
export const reviewBookingPayment = (id: string, approve: boolean, note?: string) =>
  send<unknown>("post", `/platform/bookings/payments/${id}`, approve ? { approve } : { approve, note: note?.trim() });

export const listBookingTransfers = async () => (await get<{ transfers: BookingTransfer[] }>("/platform/bookings/transfers")).transfers;

/** The full account number — audited server-side and never cached. */
export const revealTransferAccount = async (id: string) =>
  (await send<{ account: RevealedAccount }>("post", `/platform/bookings/transfers/${id}/reveal`)).account;

export const markTransferSent = (id: string, transactionId: string, note?: string) =>
  send<unknown>("post", `/platform/bookings/transfers/${id}/sent`, { note: note?.trim() || undefined, transactionId: transactionId.trim() });

/* -------------------------------------------------------------------------- */
/* Account deletions + hostel leaves (superadmin)                             */
/* -------------------------------------------------------------------------- */

export type DeletionRequest = {
  hostelIds: string[];
  id: string;
  reason: string;
  requestedAt: string;
  requestedEmail: string;
  requestedName?: string;
  requestedRole: string;
  reviewNote?: string;
  reviewStatus?: "APPROVED" | "PENDING" | "REJECTED";
  reviewedAt?: string;
  scheduledDeletionAt?: string;
};

export const listAccountDeletions = (status?: "PENDING") =>
  get<{ pendingCount: number; requests: DeletionRequest[] }>(`/platform/account-deletions?pageSize=100${status ? `&reviewStatus=${status}` : ""}`);

export const reviewAccountDeletion = (id: string, decision: "APPROVED" | "REJECTED", note?: string) =>
  send<unknown>("post", `/platform/account-deletions/${id}/review`, { decision, note: note?.trim() || undefined });

export type LeaveStatus = "APPROVED" | "CANCELLED" | "PENDING" | "RECLAIMED" | "REJECTED";

export type HostelLeave = {
  branchCount: number;
  exportSentTo: string | null;
  holdDays: number;
  holdUntil: string | null;
  hostelName: string;
  id: string;
  ownerEmail: string | null;
  ownerName: string | null;
  reason: string;
  requestedAt: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  status: LeaveStatus;
};

export type HostelLeaveDetail = {
  blockers: { code: string; message: string }[];
  branches: { id: string; name: string }[];
  hostel?: { erased: boolean; isArchived?: boolean; residents?: number; since?: string | null; status?: string | null };
  request: HostelLeave;
};

export const listHostelLeaves = async (status: "ALL" | "APPROVED" | "PENDING") =>
  (await get<{ requests: HostelLeave[] }>(`/platform/hostel-leaves?status=${status}`)).requests;

export const getHostelLeave = (id: string) => get<HostelLeaveDetail>(`/platform/hostel-leaves/${id}`);

/** Emails the ticked sections to the owner, then takes the hostel off for its hold. */
export const approveHostelLeave = (id: string, sections: string[], note?: string) =>
  send<unknown>("post", `/platform/hostel-leaves/${id}/approve`, { note: note?.trim() || undefined, sections });

export const rejectHostelLeave = (id: string, note: string) =>
  send<unknown>("post", `/platform/hostel-leaves/${id}/reject`, { note: note.trim() });

/* -------------------------------------------------------------------------- */
/* Service providers                                                          */
/* -------------------------------------------------------------------------- */

export type ProviderStatus = "APPROVED" | "HIDDEN" | "INACTIVE" | "PENDING_APPROVAL" | "REJECTED";

export type PlatformProvider = {
  area: string;
  availability: string;
  categories?: string[];
  category: string;
  city?: string;
  createdAt?: string;
  description: string;
  email?: string;
  experience: string;
  fullName: string;
  id: string;
  phone: string;
  status: ProviderStatus;
};

export const listProviders = async (status?: ProviderStatus) =>
  (await get<{ providers: PlatformProvider[] }>(`/platform/service-providers?pageSize=100${status ? `&status=${status}` : ""}`)).providers;

export const moderateProvider = (id: string, action: "approve" | "hide" | "reject", reason?: string) =>
  send<unknown>("patch", `/platform/service-providers/${id}/${action}`, reason ? { reason: reason.trim() } : {});

/* -------------------------------------------------------------------------- */
/* Inbox: feedback, reviews, complaints, audit log                            */
/* -------------------------------------------------------------------------- */

export type FeedbackStatus = "DONE" | "NEW" | "SEEN";

export type FeedbackItem = {
  appVersion: string | null;
  createdAt: string;
  hostel: string | null;
  id: string;
  kind: "BUG" | "FEEDBACK" | "IMPROVEMENT" | "SALES";
  message: string;
  page: string | null;
  platform: string;
  role: string | null;
  screenshots: { id: string; video: boolean }[];
  sender: { email: string | null; name: string; phone: string | null };
  status: FeedbackStatus;
};

export const listFeedback = (status?: FeedbackStatus) =>
  get<{ counts: Record<string, number>; items: FeedbackItem[] }>(`/platform/feedback${status ? `?status=${status}` : ""}`);

export const setFeedbackStatus = (id: string, status: FeedbackStatus) => send<unknown>("patch", `/platform/feedback/${id}`, { status });

export type PlatformReview = {
  comment: string;
  createdAt?: string;
  hostelId: string;
  id: string;
  overallRating: number;
  status: "HIDDEN" | "VISIBLE";
};

export const listPlatformReviews = async () => (await get<{ reviews: PlatformReview[] }>("/platform/reviews?pageSize=100")).reviews;

export const setReviewHidden = (id: string, hidden: boolean) => send<unknown>("patch", `/platform/reviews/${id}/${hidden ? "hide" : "unhide"}`, {});

export type PlatformComplaint = {
  category: string;
  createdAt: string | null;
  hostelId: string;
  hostelName: string;
  id: string;
  isAnonymous: boolean;
  isOverdue: boolean;
  resolvedAt: string | null;
  slaDueAt: string | null;
  status: string;
  title: string;
};

export const listPlatformComplaints = () =>
  get<{ complaints: PlatformComplaint[]; statusCounts: Record<string, number>; total: number }>("/platform/complaints?pageSize=100");

export type AuditEntry = {
  action: string;
  actorLabel: string;
  createdAt: string | null;
  entityType: string;
  hostelLabel: string | null;
  id: string;
  ipAddress: string | null;
};

export const listAuditLog = async () => (await get<{ logs: AuditEntry[] }>("/platform/audit-logs?limit=150")).logs;

/* -------------------------------------------------------------------------- */
/* Field team                                                                 */
/* -------------------------------------------------------------------------- */

export type TeamMember = {
  cashCollected: number;
  deletable: boolean;
  email: string;
  hostelsRegistered: number;
  id: string;
  joinedAt: string | null;
  lastLoginAt: string | null;
  name: string;
  phone: string;
  status: string;
};

export type TeamInvite = { email: string; expired: boolean; expiresAt: string; id: string; invitedAt: string | null; name: string };

export type TeamRegistration = {
  agentName: string;
  cashCollected: number;
  hostelId: string;
  hostelName: string;
  invoiceNumber: string;
  onlineCollected: number;
  outstanding: number;
  paid: number;
  planName: string;
  price: number;
  registeredAt: string | null;
};

export const getTeam = () => get<{ invites: TeamInvite[]; members: TeamMember[]; registrations: TeamRegistration[] }>("/platform/team");

export const setTeamMemberActive = (id: string, active: boolean) =>
  send<unknown>("patch", `/platform/team/members/${id}`, { action: active ? "REINSTATE" : "SUSPEND" });

export const inviteTeamMember = async (email: string, name: string) =>
  (
    await send<{ results: { delivered: boolean; email: string; error: string | null; sent: boolean }[] }>("post", "/platform/admins/invites", {
      invitations: [{ email: email.trim(), name: name.trim() || undefined }],
      role: "PLATFORM_AGENT",
    })
  ).results[0];

export const cancelTeamInvite = (id: string) => send<unknown>("delete", `/platform/admins/invites/${id}`);

/* -------------------------------------------------------------------------- */
/* Hostel payout accounts, booking history, plan recharge                     */
/* -------------------------------------------------------------------------- */

/** Web `PayoutAccountForReview`: where a hostel's booking payouts go. */
export type PayoutAccountForReview = {
  bankName: string;
  branch: string;
  holderName: string;
  hostelId: string;
  hostelName: string;
  maskedNumber: string;
  methodLabel: string;
  reviewNote: string | null;
  sharedWith: string[];
  status: "PENDING_REVIEW" | "REJECTED" | "VERIFIED";
  submittedAt: string;
};

export const listPayoutAccounts = async (status?: PayoutAccountForReview["status"]) =>
  (await get<{ accounts: PayoutAccountForReview[] }>(`/platform/bookings/payout-accounts${status ? `?status=${status}` : ""}`)).accounts;

export const listPendingPayoutAccounts = () => listPayoutAccounts("PENDING_REVIEW");

/** Verify (payouts can go there) or send back with a note the owner reads. */
export const reviewPayoutAccount = (hostelId: string, approve: boolean, note?: string) =>
  send<unknown>("post", `/platform/bookings/payout-accounts/${hostelId}/review`, { approve, note: note?.trim() || undefined });

/** The full number — audited server-side and never cached. */
export const revealPayoutAccount = async (hostelId: string) =>
  (await send<{ account: RevealedAccount }>("post", `/platform/bookings/payout-accounts/${hostelId}/reveal`)).account;

/** Web `PlatformBookingView`, the fields the history rows read. */
export type PlatformBooking = {
  code: string;
  createdAt: string;
  fee: number;
  guest: { email: string; name: string; phone: string };
  hostel: { id: string; name: string };
  id: string;
  kind: string;
  plannedMoveIn: string | null;
  status: string;
};

export type PlatformBookings = {
  bookings: PlatformBooking[];
  counts: { holds: number; payments: number; payoutsDue: number; refundsDue: number; waiting: number };
};

export const listPlatformBookings = (tab: "all" | "holds" | "waiting" = "all") => get<PlatformBookings>(`/platform/bookings?tab=${tab}`);

/** The plan catalogue the recharge sheet picks from (web reads the same). */
export type CatalogPlan = { id: string; monthly: number; name: string };

export const listCatalogPlans = async () =>
  (await get<{ config: { plans?: { plans?: CatalogPlan[] } } }>("/public/site-config")).config.plans?.plans ?? [];

/** Records a paid recharge, lifts any suspension and tells the owner. */
export const rechargeHostelPlan = (id: string, planId: string, months: number) =>
  send<{ currentPeriodEnd: string; planName: string }>("post", `/platform/hostels/${id}/recharge`, { months, planId });

/** Sends the owner their sign-in invite again. */
export const sendOwnerInvite = (id: string) => send<unknown>("patch", `/platform/hostels/${id}/owner-invite`, {});

export type { HostelPlan };

export const listHostelPlans = async () => (await get<{ subscriptions: HostelPlan[] }>("/platform/subscriptions/hostels")).subscriptions;
