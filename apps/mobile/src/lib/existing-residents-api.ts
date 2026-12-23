import { API_BASE_URL, api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";

/**
 * Residents already living in the hostel when it joined
 * (docs/EXISTING_RESIDENTS.md). Mirrors
 * `apps/web/src/modules/residents/existing-residents.service.ts` — read that
 * service, not this file, when the two disagree.
 */

const BASE = "/hostel-admin/residents/existing";

/** An agent fills the same list for a hostel they filed, before its owner signs in. */
const base = (team?: string) => (team ? `/team/hostels/${team}/existing-residents` : BASE);

export type ExistingRow = {
  /** Still owed: one joining bill when the list is added. Left out when 0. */
  admissionDue?: number;
  depositDue?: number;
  depositPaid: number;
  email: string;
  fullName: string;
  id: string;
  joinedDate: string | null;
  monthlyRent: number | null;
  oldDues: number;
  paidTill: string | null;
  phone: string;
  residentId: string | null;
  /** `101` — needed when the hostel keeps floors and rooms. */
  roomNumber: string;
  roomType: string;
};

/** A numbered room a line can go into, with its free beds now. */
export type ExistingNumberedRoom = { beds: number; floor: number; free: number; id: string; number: string; roomType: string };

export type ExistingRowField =
  | "email"
  | "fullName"
  | "joinedDate"
  | "monthlyRent"
  | "paidTill"
  | "phone"
  | "roomNumber"
  | "roomType";

export type ExistingCheckedRow = {
  added: boolean;
  bills: {
    months: { amount: number; label: string; period: string }[];
    oldDues: number;
    total: number;
  } | null;
  id: string;
  problems: { field: ExistingRowField; message: string }[];
  rent: number | null;
};

export type ExistingCheck = {
  listProblems: string[];
  ready: boolean;
  roomTypes: { freeBeds: number; inList: number; roomType: string }[];
  rows: ExistingCheckedRow[];
  toAdd: number;
  withProblems: number;
};

export type ExistingAddResult = {
  added: number;
  billsRaised: number;
  problems: { message: string; name: string }[];
};

export type ExistingResidentsView = {
  check: ExistingCheck | null;
  currentMonth: { label: string; period: string };
  hostel: { id: string; name: string };
  lastAdded: (ExistingAddResult & { addedAt: string }) | null;
  list: { id: string; rows: ExistingRow[]; updatedAt: string | null } | null;
  /** Null when the hostel keeps room types only — then no line needs a room number. */
  numberedRooms?: ExistingNumberedRoom[] | null;
  roomTypes: { freeBeds: number; monthlyRent: number | null; roomType: string }[];
};

/** A row as the screen sends it: no `residentId`, and no `id` until the server gave one. */
export type ExistingRowInput = Omit<ExistingRow, "id" | "residentId"> & { id?: string };

export async function getExistingResidents(team?: string) {
  return unwrap(await api.get<ApiEnvelope<ExistingResidentsView>>(base(team)));
}

export async function saveExistingResidents(rows: ExistingRowInput[], team?: string) {
  return unwrap(await api.put<ApiEnvelope<ExistingResidentsView>>(base(team), { rows }));
}

export async function uploadExistingResidentsFile(input: {
  contentBase64: string;
  fileName: string;
}, team?: string) {
  return unwrap(
    await api.post<ApiEnvelope<{ notes: string[]; read: number; view: ExistingResidentsView }>>(
      `${base(team)}/file`,
      input,
    ),
  );
}

export async function addExistingResidents(team?: string) {
  return unwrap(
    await api.post<ApiEnvelope<{ result: ExistingAddResult; view: ExistingResidentsView }>>(
      `${base(team)}/add`,
    ),
  );
}

export async function clearExistingResidents(team?: string) {
  return unwrap(await api.delete<ApiEnvelope<ExistingResidentsView>>(base(team)));
}

export function existingResidentsTemplateUrl(team?: string) {
  return `${API_BASE_URL}/api/v1${base(team)}/template`;
}

/** One scanned person who already lived here, added off the intake's bed step. */
export async function addScannedExistingResident(
  input: Omit<ExistingRowInput, "id" | "monthlyRent"> & {
    /** Rent already paid towards the oldest month due; comes off that bill. */
    partPaid?: number;
    userResidentId?: string;
    /** The admission form, kept on the resident. */
    details?: import("@/lib/resident-details").ResidentDetails;
    admissionFormId?: string;
    photo?: { claimToken: string; fileAssetId: string };
    documents?: { claimToken: string; fileAssetId: string; kind: "APPLICANT_ID" | "GUARDIAN_ID" }[];
  },
) {
  return unwrap(
    await api.post<ApiEnvelope<{ residentId: string | null; result: ExistingAddResult }>>(
      `${BASE}/one`,
      input,
    ),
  );
}
