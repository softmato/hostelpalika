import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";

/** One time the platform's support opened this hostel's portal (web: Support access). */
export type SupportSession = {
  adminName: string;
  /** Every change made; `log` carries only the latest of them. */
  changes: number;
  createdAt: string;
  /** Null while open, and when the time ran out without anyone closing it. */
  endedAt: string | null;
  expiresAt: string;
  id: string;
  isActive: boolean;
  log: { action: string; area: string; at: string; id: string }[];
};

/** `GET /hostel-admin/support-sessions`: owner only, newest first. */
export async function listSupportSessions() {
  return unwrap(await api.get<ApiEnvelope<{ sessions: SupportSession[] }>>("/hostel-admin/support-sessions")).sessions;
}
