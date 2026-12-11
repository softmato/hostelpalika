/** Web `HostelPlan` (Hostels → Subscriptions): each hostel's plan as it stands. */
export type HostelPlan = {
  currentPeriodEnd: string | null;
  freeUntil: string | null;
  hostelId: string;
  lifetime: boolean;
  owed: number;
  planName: string | null;
  status: string;
  trialEndsAt: string | null;
};

export type PlanStanding = "ACTIVE" | "CANCELLED" | "DUE" | "EXPIRED" | "FREE" | "LIFETIME" | "NONE" | "TRIAL" | "UNPAID";

const future = (iso: string | null, now: number) => iso !== null && Date.parse(iso) > now;

/** Web `standingOf` on the Subscriptions page — keep the two in step. */
export function planStanding(plan: HostelPlan | undefined, now: number): PlanStanding {
  if (!plan) return "NONE";
  if (plan.lifetime) return "LIFETIME";
  if (plan.status === "CANCELLED") return "CANCELLED";
  if (plan.status === "PAST_DUE") return future(plan.currentPeriodEnd, now) ? "DUE" : "EXPIRED";
  if (plan.status === "ACTIVE") {
    const end = plan.currentPeriodEnd ? Date.parse(plan.currentPeriodEnd) : null;
    const within = (iso: string | null) => end !== null && iso !== null && end <= Date.parse(iso);
    if (!future(plan.currentPeriodEnd, now)) return "EXPIRED";
    if (within(plan.trialEndsAt)) return "TRIAL";
    if (within(plan.freeUntil)) return "FREE";
    return "ACTIVE";
  }
  if (plan.status === "EXPIRED") return "EXPIRED";
  if (future(plan.freeUntil, now)) return "FREE";
  if (future(plan.trialEndsAt, now)) return "TRIAL";
  return "UNPAID";
}
