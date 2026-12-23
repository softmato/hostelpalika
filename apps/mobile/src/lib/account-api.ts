/**
 * Account deletion — `GET/POST /users/account-deletion`.
 *
 * Typed off `account-deletion.service.ts`'s `getAccountDeletionStatus` and
 * `resolvePathway`, and `accountDeletionRequestSchema`.
 *
 * ## The server decides what "delete my account" means
 *
 * `resolvePathway` reads the role and the account's attachments and returns one of
 * four answers. The client never guesses: it renders the pathway it is given, with
 * that pathway's own copy, because the consequence is different in each case —
 * a guardian loses access to a resident rather than their account, and a hostel
 * admin starts a conversation with the platform rather than a countdown.
 *
 * **A resident living in a hostel is `BLOCKED`**, which makes it the most likely
 * pathway on this app: `ACTIVE` and `PENDING` residencies both block, and the
 * account becomes deletable after they move out.
 */

import type { DeletionPathway } from "@/lib/account-pathways";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";

export type DeletionRequest = {
  kind: string;
  reason: string;
  requestedAt: string;
  reviewStatus?: string;
  scheduledDeletionAt?: string;
};

export type DeletionStatus = {
  /** Set only on `BLOCKED`, and it is the sentence to show. */
  blockedReason?: string;
  graceperiodDays: number;
  /** Named on `PLATFORM_REVIEW` so the owner can see what hangs off the account. */
  hostelNames: string[];
  pathway: DeletionPathway;
  /** An already-open request. Its presence replaces the whole action. */
  request: DeletionRequest | null;
};

export async function getDeletionStatus() {
  const response = await api.get<ApiEnvelope<DeletionStatus>>("/users/account-deletion");

  return unwrap(response);
}

/**
 * **201.** `reason` is required and **min 10 characters** after trimming — the
 * minimum exists so a single character cannot satisfy a field the platform owner
 * has to read and act on (PRIVACY_POLICY.md §8.1).
 *
 * The response carries the server's own `message`, which differs by pathway, so
 * show that rather than a string of our own.
 */
export async function requestAccountDeletion(reason: string) {
  const response = await api.post<
    ApiEnvelope<{ pathway: DeletionPathway; request: DeletionRequest }> & {
      message: string;
    }
  >("/users/account-deletion", { reason });

  return { data: unwrap(response), message: response.data.message };
}

/* ── Access logins — `/users/temporary-credentials` ─────────────────────── */

/** A second username and password that opens this same account until it expires. */
export type AccessLogin = {
  createdAt: string | null;
  expiresAt: string;
  id: string;
  label: string;
  lastUsedAt: string | null;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  useCount: number;
  username: string;
};

export async function listAccessLogins() {
  return unwrap(
    await api.get<ApiEnvelope<{ credentials: AccessLogin[]; limit: number }>>("/users/temporary-credentials"),
  );
}

/** `expiresInHours: 0` never expires (hostel owner only). The password comes back once, here. */
export async function createAccessLogin(input: {
  expiresInHours: number;
  label?: string;
  password?: string;
  username: string;
}) {
  return unwrap(
    await api.post<ApiEnvelope<{ credential: AccessLogin; password: string }>>("/users/temporary-credentials", input),
  );
}

/** Signs out anyone using it, at once. */
export async function revokeAccessLogin(id: string) {
  await api.delete(`/users/temporary-credentials/${encodeURIComponent(id)}`);
}

/** The account's hearted hostels. Adds and removes in one call; answers with the whole list of ids. */
export async function updateSavedHostels(input: { add?: string[]; remove?: string[] }) {
  return unwrap(await api.post<ApiEnvelope<{ ids: string[] }>>("/account/saved-hostels", input)).ids;
}
