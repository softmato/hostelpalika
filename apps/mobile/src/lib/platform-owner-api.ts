import type { DownloadFormat } from "@/components/manage/download-sheet";
import { API_BASE_URL } from "@/lib/api";
import { get, send } from "@/lib/platform-admin-api";
import type { Shape } from "@/lib/shape";

/**
 * The superadmin's commercial and settings work: support sessions, the supply
 * store's catalogue, sponsors, the offer program, referrals, the admins, and
 * every settings document. Same routes as the web's pages of the same names.
 */

/* Support ------------------------------------------------------------------ */

export type SupportSession = {
  adminName: string;
  changes: number;
  createdAt: string;
  endedAt: string | null;
  expiresAt: string;
  hostelId: string;
  hostelName: string;
  hostelSlug: string;
  id: string;
  isActive: boolean;
  /** Opened by this very login: its portal opens again without the PIN. */
  isMine?: boolean;
};

export const listSupportSessions = async () => (await get<{ sessions: SupportSession[] }>("/platform/support-sessions")).sessions;
export const openSupportSession = async (hostelId: string, pin: string) =>
  (await send<{ session: SupportSession }>("post", "/platform/support-sessions", { hostelId, pin })).session;
export const endSupportSession = (id: string) => send<unknown>("post", `/platform/support-sessions/${id}/end`, {});

/* Supply store ------------------------------------------------------------- */

export type OwnerCategory = {
  icon: string;
  id: string;
  imageAssetId: string;
  imageUrl: string;
  isActive: boolean;
  name: string;
  priority: number;
  productCount: number;
  slug: string;
};

export type OwnerProduct = {
  categoryId: string;
  categoryName: string;
  /** Paisa, like `price`. */
  compareAtPrice: number | null;
  description: string;
  id: string;
  images: { assetId: string; url: string }[];
  isActive: boolean;
  isFeatured: boolean;
  maxOrderQuantity: number;
  minOrderQuantity: number;
  name: string;
  price: number;
  slug: string;
  stockOnHand: number;
  summary: string;
  tags: string[];
  trackStock: boolean;
  unit: string;
};

export type StoreSettings = Shape & { isOpen: boolean };

export const listOwnerProducts = async () => (await get<{ products: OwnerProduct[] }>("/platform/store/products")).products;
export const listOwnerCategories = async () => (await get<{ categories: OwnerCategory[] }>("/platform/store/categories")).categories;
export const getStoreSettings = async () => (await get<{ config: StoreSettings }>("/platform/store/config")).config;
export const saveStoreSettings = (patch: Shape) => send<unknown>("patch", "/platform/store/config", patch);
export const saveProduct = (id: string | null, input: Shape) =>
  id ? send<unknown>("patch", `/platform/store/products/${id}`, input) : send<unknown>("post", "/platform/store/products", input);
export const deleteProduct = (id: string) => send<unknown>("delete", `/platform/store/products/${id}`);
export const saveCategory = (id: string | null, input: Shape) =>
  id ? send<unknown>("patch", `/platform/store/categories/${id}`, input) : send<unknown>("post", "/platform/store/categories", input);
export const deleteCategory = (id: string) => send<unknown>("delete", `/platform/store/categories/${id}`);

/** A handle from a name; only ever a default, an existing one is never rewritten. */
export const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/* Sponsors ----------------------------------------------------------------- */

export type OwnerSponsor = {
  accentColor: string;
  clickCount: number;
  ctaLabel: string;
  endsAt: string | null;
  highlight: string;
  id: string;
  imageUrl: string;
  impressionCount: number;
  isActive: boolean;
  kind: "BUSINESS" | "COLLEGE" | "HOSTEL" | "OTHER";
  linkUrl: string;
  name: string;
  priority: number;
  startsAt: string | null;
  subtitle: string;
};

export const listSponsors = () =>
  get<{ sponsors: OwnerSponsor[]; summary: { live: number; total: number } }>("/platform/sponsors?status=all");
export const saveSponsor = (id: string | null, input: Shape) =>
  id ? send<unknown>("patch", `/platform/sponsors/${id}`, input) : send<unknown>("post", "/platform/sponsors", input);
export const deleteSponsor = (id: string) => send<unknown>("delete", `/platform/sponsors/${id}`);

/* Offer program ------------------------------------------------------------ */

export type Perk = {
  description: string;
  giftValue: number | null;
  id: string;
  imageUrl: string;
  isActive: boolean;
  kind: "FEE_OFF" | "GIFT";
  partner: string;
  percentOff: number | null;
  sortOrder: number;
  title: string;
};

export type AwardStatus = "APPLIED" | "AWARDED" | "CANCELLED" | "DELIVERED";

export type Award = {
  appliedAmount: number | null;
  hostelName: string;
  hostelPaidAt: string | null;
  id: string;
  kind: "FEE_OFF" | "GIFT";
  percentOff: number | null;
  residentName: string;
  status: AwardStatus;
  title: string;
};

export type OfferOverview = {
  awards: Award[];
  eligible: {
    award: { id: string; status: AwardStatus; title: string } | null;
    certifiedAmount: number;
    certifiedCount: number;
    hostelName: string;
    residentId: string;
    residentName: string;
  }[];
  owedToHostels: { amount: number; count: number };
  perks: Perk[];
  quarter: { isCurrent: boolean; key: string; label: string; next: string | null; previous: string };
};

export const getOfferOverview = (quarter: string | null) =>
  get<OfferOverview>(`/platform/offer-program${quarter ? `?quarter=${encodeURIComponent(quarter)}` : ""}`);
export const giveOffer = (input: { perkId: string; quarter: string; residentId: string }) =>
  send<unknown>("post", "/platform/offer-program/awards", input);
export const updateAward = (id: string, action: "cancel" | "deliver" | "hostel-paid") =>
  send<unknown>("patch", `/platform/offer-program/awards/${id}`, { action });
export const savePerk = (id: string | null, input: Shape) =>
  id ? send<unknown>("patch", `/platform/offer-program/perks/${id}`, input) : send<unknown>("post", "/platform/offer-program/perks", input);
export const deletePerk = (id: string) => send<unknown>("delete", `/platform/offer-program/perks/${id}`);

/* Referrals ---------------------------------------------------------------- */

export type PartnerCode = {
  code: string;
  commissionType: "AMOUNT" | "PERCENT";
  commissionValue: number;
  contact: string;
  creator: { email: string; username: string } | null;
  discountPercent: number;
  id: string;
  link: string;
  name: string;
  note: string;
  offerDays: number;
  offerMonths: number;
  offerText: string;
  stats: { commission: number; live: number; paid: number; purchased: number; registered: number };
  /** PENDING: a creator's own sign-up, waiting for an offer and a commission. */
  status: "ACTIVE" | "INACTIVE" | "PENDING";
};

export type HostelReferral = {
  code: string;
  commission: { amount: number; paidAt: string | null; status: "EARNED" | "NONE" | "PAID" };
  createdAt: string;
  from: string;
  hostelName: string;
  id: string;
  kind: "HOSTEL" | "PARTNER";
  liveAt: string | null;
  refereeReward: string;
  referrerReward: string;
  status: "LIVE" | "PENDING";
};

type Bonus = { days: number; months: number };

export type ReferralOverview = {
  partnerCodes: PartnerCode[];
  referrals: HostelReferral[];
  settings: { enabled: boolean; referee: Bonus; referrer: Bonus };
  totals: { commissionOwed: number; live: number; registered: number };
};

export type Withdrawal = {
  amount: number;
  code: string;
  creatorName: string;
  decidedAt: string | null;
  id: string;
  note: string;
  payout: { accountName: string; accountNumber: string; bankName: string; method: "BANK" | "ESEWA" | "KHALTI" };
  requestedAt: string;
  status: "PAID" | "REJECTED" | "REQUESTED";
};

const REFERRALS = "/platform/hostel-referrals";

export const getReferralOverview = () => get<ReferralOverview>(REFERRALS);
export const saveReferralProgram = (input: Shape) => send<unknown>("put", REFERRALS, input);
export const markCommissionPaid = (id: string) => send<unknown>("patch", `${REFERRALS}/${id}`, {});
export const savePartnerCode = (id: string | null, input: Shape) =>
  id ? send<unknown>("patch", `${REFERRALS}/codes/${id}`, input) : send<unknown>("post", `${REFERRALS}/codes`, input);
export const listWithdrawals = async () => (await get<{ withdrawals: Withdrawal[] }>(`${REFERRALS}/withdrawals`)).withdrawals;
export const decideWithdrawal = (id: string, status: "PAID" | "REJECTED", note: string) =>
  send<unknown>("patch", `${REFERRALS}/withdrawals/${id}`, { note: note.trim() || undefined, status });

/* Bookings ----------------------------------------------------------------- */

export type PausedHostel = { automatic: boolean; id: string; name: string; pausedAt: string; reason: string | null };

/** Cancels a paid booking and refunds it in full; the person and the hostel both read the reason. */
export const cancelBooking = (id: string, reason: string) => send<unknown>("delete", `/platform/bookings/${id}`, { data: { reason } });
export const listPausedHostels = async () => (await get<{ pausedHostels: PausedHostel[] }>("/platform/bookings?tab=paused")).pausedHostels;
export const pauseHostelBookings = (hostelId: string, paused: boolean, reason?: string) =>
  send<unknown>("post", `/platform/bookings/hostels/${hostelId}/pause`, { paused, reason });

/** A money setting edited but not yet confirmed from the owner's email. */
export type PendingChange = { expiresAt: string; id: string; sentTo: string };

export const getBookingSettings = () => get<{ config: Shape; pending: PendingChange | null }>("/platform/bookings/settings");
export const saveBookingSettings = (config: Shape) => send<unknown>("post", "/platform/bookings/settings", config);
export const cancelPendingChange = (id: string) => send<unknown>("delete", `/platform/setting-changes/${id}`);

/* Admins, operations, field-team money ------------------------------------- */

export type PlatformAdmin = {
  createdAt: string | null;
  email: string;
  id: string;
  lastLoginAt: string | null;
  mustChangePassword: boolean;
  name: string;
  phone: string;
  role: string;
  status: string;
};

export type AdminInvite = { email: string; expired: boolean; expiresAt: string; id: string; name: string; role: string };

export const listPlatformAdmins = async () => (await get<{ admins: PlatformAdmin[] }>("/platform/admins")).admins;
export const listAdminInvites = async () => (await get<{ invites: AdminInvite[] }>("/platform/admins/invites")).invites;
export const inviteAdmin = (input: Shape) =>
  send<{ delivered: boolean; deliveryReason: string | null }>("post", "/platform/admins/invites", input);
export const cancelPendingInvite = (id: string) => send<unknown>("delete", `/platform/admins/invites/${id}`);
export const createAdmin = (input: Shape) => send<{ temporaryPassword: string }>("post", "/platform/admins", input);
export const changeAdminRole = (id: string, role: string) => send<unknown>("patch", `/platform/admins/${id}`, { role });
export const revokeAdmin = (id: string) => send<unknown>("delete", `/platform/admins/${id}`);

export const getOperations = () => get<{ config: Shape; pendingQrChange: PendingChange | null }>("/platform/operations-config");
/** Merged on the server: send only the part that changed. */
export const saveOperations = (patch: Shape) => send<{ pendingQrChange?: PendingChange | null }>("put", "/platform/operations-config", patch);

export type TeamWallet = {
  agentId: string;
  balance: number;
  earned: number;
  email: string;
  lastPayoutAt: string | null;
  name: string;
  paidOut: number;
};

export const getTeamWallets = () => get<{ ratePercent: number; setupFee: number; wallets: TeamWallet[] }>("/platform/team/wallets");
export const payTeamMember = (agentId: string, input: Shape) => send<unknown>("post", `/platform/team/wallets/${agentId}`, input);

/* Announcements ------------------------------------------------------------ */

export type Campaign = {
  body: string;
  id: string;
  recipientCount: number;
  scheduledFor?: string;
  sentAt?: string;
  stats: { read: number; sent: number };
  status: string;
  title: string;
};

export type NoticeResult = {
  emailed: number;
  pushed: number;
  results: { emailed: boolean | null; hostelName: string; pushed: boolean | null; reason?: string }[];
  total: number;
};

export const listAnnouncements = async () => (await get<{ campaigns: Campaign[] }>("/platform/notifications")).campaigns;
export const sendAnnouncement = async (input: Shape) => (await send<{ campaign: Campaign }>("post", "/platform/notifications", input)).campaign;
export const sendHostelNotice = (input: { body: string; channels: string[]; hostelIds: string[]; title: string }) =>
  send<NoticeResult>("post", "/platform/hostels/notice", input);

/* Website config ----------------------------------------------------------- */

export const getSiteConfig = async () => (await get<{ config: Record<string, unknown> }>("/platform/site-config")).config;
export const saveConfigSection = (section: string, value: unknown) => send<unknown>("put", `/platform/site-config/${section}`, value);

/* Reports ------------------------------------------------------------------ */

export type QuestionCallNumbers = {
  byHostel: { clicks: number; conversionRate: number; conversions: number; hostelId: string; hostelName: string }[];
  summary: { conversionRate: number; conversions: number; totalClicks: number; uniqueResidents: number };
};

export type BackupStatus = {
  backup: { at: string; collections: number; stale: boolean } | null;
  drill: { at: string; mismatches: { collection: string }[]; ok: boolean } | null;
  lastPassedDrill: { at: string } | null;
};

export const getPlatformReport = async () => (await get<{ report: Record<string, unknown> }>("/platform/reports/dashboard")).report;
export const QUESTIONCALL_CSV_URL = `${API_BASE_URL}/api/v1/platform/questioncall/analytics?format=csv`;
export const getQuestionCallNumbers = () => get<QuestionCallNumbers>("/platform/questioncall/analytics");
export const getBackupStatus = () => get<BackupStatus>("/platform/backup-status");
export const platformReportUrl = (report: string, format: DownloadFormat, months: number) =>
  `${API_BASE_URL}/api/v1/platform/reports/export?report=${report}&format=${format}&months=${months}`;

/* Guide votes, erasing a hostel -------------------------------------------- */

export type GuideVotes = {
  pages: { helpful: number; notHelpful: number; page: string }[];
  reasons: { createdAt: string; id: string; page: string; reason: string; role: string | null }[];
};

export const getGuideVotes = () => get<GuideVotes>("/platform/guide-feedback");
export const eraseHostel = (id: string) => send<{ documentsDeleted: number; objectsDeleted: number }>("delete", `/platform/hostels/${id}`);

/* Every hostel's bills -------------------------------------------------------- */

export type HostelBill = { dueAmount: number; dueDate: string | null; hostelName: string; id: string; month: string; paidAmount: number; status: string };
export type HostelProof = { amount: number; hostelName: string; id: string; month: string; status: string; submittedAt: string | null; transactionCode: string };
export const getHostelPayments = () =>
  get<{
    overview: { outstanding: number; pendingProofs: number; totalDue: number; totalPaid: number };
    proofs: HostelProof[];
    recent: HostelBill[];
  }>("/platform/payments");

/** Which of the two web sidebars people keep. */
export const getSidebarUsage = () =>
  get<{ accounts: number; styles: { durationMs: number; style: "compact" | "open"; users: number; views: number }[]; switches: number }>("/platform/sidebar-usage");
