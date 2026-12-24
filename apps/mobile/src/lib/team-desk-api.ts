import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import type { GeocodeHit } from "@/lib/admin-manage-api";

/** The field agent's own desk (web `/team`), and the creator's page (web `/c/username`). */

export type Registration = {
  area: string;
  cashCollected: number;
  city: string;
  dueBy: string | null;
  /** The last free day of the plan; null for a hostel that went live without free months. */
  freeUntil: string | null;
  hostelId: string;
  hostelName: string;
  outstanding: number;
  ownerPhone: string;
  paid: number;
  planName: string;
  price: number;
  registeredAt: string | null;
  setupFee: { amount: number; collected: number } | null;
  subscriptionStatus: string;
};

export type DeskSummary = { cashCollected: number; collected: number; hostelsRegistered: number; outstanding: number; pastDue: number };

export type AgentWallet = {
  entries: { amount: number; at: string; hostelName: string; id: string; method: string | null; type: "COMMISSION" | "PAYOUT" }[];
  wallet: {
    balance: number;
    earned: number;
    paidOut: number;
    pending: number;
    ratePercent: number;
    today: { commission: number; due: number; hostels: number; paid: number };
  };
};

export type AgreementStatus = "ACTIVE" | "ENDED" | "SIGNED";

export type Agreement = {
  canEdit: boolean;
  hostelName: string;
  id: string;
  location: string;
  notes: string;
  ownerName: string;
  phone: string;
  refCode: string;
  signedBy: string;
  signedOn: string;
  status: AgreementStatus;
};

const get = async <T>(path: string) => unwrap(await api.get<ApiEnvelope<T>>(path));

export const listRegistrations = async () => (await get<{ registrations: Registration[] }>("/team/hostels")).registrations;
export const getDeskSummary = async () => (await get<{ summary: DeskSummary }>("/team/summary")).summary;
export const getAgentWallet = () => get<AgentWallet>("/team/wallet");
export const getSetupFee = () => get<{ setupFee: number; trialDays: number }>("/team/setup-fee");
export const checkOwnerEmail = (email: string) =>
  get<{ status: string; usedBy: string | null }>(`/team/email-check?email=${encodeURIComponent(email)}`);

/** The owner's own address lookup, open to an agent for a hostel that does not exist yet. */
export async function geocodeForTeam(query: string | { lat: number; lng: number }): Promise<GeocodeHit[]> {
  const response = await api.get<
    ApiEnvelope<{ results: { address: Omit<GeocodeHit, "displayName" | "lat" | "lng">; coordinates: { lat: number; lng: number }; label: string }[] }>
  >("/team/geocode", { params: typeof query === "string" ? { limit: 6, q: query } : query });

  return unwrap(response).results.map(({ address, coordinates, label }) => ({ ...address, displayName: label, ...coordinates }));
}

/** Files the hostel, records the cash and publishes it, in one request. */
export const registerHostel = async (input: Record<string, unknown>) =>
  unwrap(await api.post<ApiEnvelope<{ hostel: { id: string } }>>("/team/hostels", input)).hostel;

export const getTrackSheet = () => get<{ nextSequence: number; rows: Agreement[]; you: string }>("/team/registration-track-sheet");
/** Only the lines that changed; a line without `id` is new. */
export const saveTrackSheet = async (input: { removed?: string[]; rows: Record<string, unknown>[] }) =>
  unwrap(await api.put<ApiEnvelope<unknown>>("/team/registration-track-sheet", { removed: [], ...input }));

/* Creator ------------------------------------------------------------------ */

export type CreatorPayout = { accountName: string; accountNumber: string; bankName: string; method: "BANK" | "ESEWA" | "KHALTI" };

export type CreatorBoard = {
  account: { email: string; image: string | null; name: string; username: string };
  code: {
    code: string;
    commissionType: "AMOUNT" | "PERCENT";
    commissionValue: number;
    link: string;
    offerText: string;
    status: "ACTIVE" | "INACTIVE" | "PENDING";
  } | null;
  payout: CreatorPayout | null;
  referrals: {
    commission: { amount: number; status: "EARNED" | "NONE" | "PAID" };
    hostelName: string;
    id: string;
    joinedAt: string;
    status: "LIVE" | "PENDING";
  }[];
  stats: { available: number; earned: number; live: number; paid: number; purchased: number; registered: number; requested: number } | null;
  withdrawals: { amount: number; id: string; note: string; requestedAt: string; status: "PAID" | "REJECTED" | "REQUESTED" }[];
};

export const getCreatorBoard = () => get<CreatorBoard>("/creator");
export const saveCreatorPayout = async (input: CreatorPayout) => unwrap(await api.put<ApiEnvelope<CreatorBoard>>("/creator/payout", input));
export const saveCreatorProfile = async (input: { name?: string; photoUrl?: string | null; username?: string }) =>
  unwrap(await api.put<ApiEnvelope<CreatorBoard>>("/creator/profile", input));
export const requestWithdrawal = async () => unwrap(await api.post<ApiEnvelope<CreatorBoard>>("/creator/withdrawals"));
export const changePassword = async (currentPassword: string, newPassword: string) =>
  unwrap(await api.post<ApiEnvelope<unknown>>("/auth/change-password", { currentPassword, newPassword }));
