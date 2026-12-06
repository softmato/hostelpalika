/**
 * A hostel's `status` in the owner's words, with the badge tone that carries it.
 * One map for every place a hostel or branch is listed, so a draft never reads
 * as "DRAFT" on one screen and "KYC to finish" on the next.
 */
export const HOSTEL_STATUS: Record<string, { label: string; tone: "amber" | "green" | "rose" | "slate" }> = {
  APPROVED: { label: "Approved", tone: "green" },
  DRAFT: { label: "Draft", tone: "slate" },
  PENDING_APPROVAL: { label: "In review", tone: "amber" },
  PUBLISHED: { label: "Live", tone: "green" },
  REJECTED: { label: "Not approved", tone: "rose" },
  SUSPENDED: { label: "Suspended", tone: "rose" },
};

export function hostelStatus(status: string) {
  return HOSTEL_STATUS[status] ?? { label: status, tone: "slate" as const };
}
