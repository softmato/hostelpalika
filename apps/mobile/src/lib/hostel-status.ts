import type { BadgeTone } from "@/lib/status";

/**
 * A hostel's `status` in the owner's words — the same labels the web portal's
 * `hostel-status.ts` uses, so a branch reads the same on both.
 */
const HOSTEL_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  APPROVED: { label: "Approved", tone: "success" },
  DRAFT: { label: "Draft", tone: "neutral" },
  PENDING_APPROVAL: { label: "In review", tone: "warning" },
  PUBLISHED: { label: "Live", tone: "success" },
  REJECTED: { label: "Not approved", tone: "danger" },
  SUSPENDED: { label: "Suspended", tone: "danger" },
};

export function hostelStatus(status: string): { label: string; tone: BadgeTone } {
  return HOSTEL_STATUS[status] ?? { label: status, tone: "neutral" };
}
