import { describe, expect, it } from "vitest";

import { type HostelPlan, planStanding } from "./plan-standing";

const now = Date.parse("2026-12-11T00:00:00Z");
const plan = (over: Partial<HostelPlan>): HostelPlan => ({
  currentPeriodEnd: null,
  freeUntil: null,
  hostelId: "h",
  lifetime: false,
  owed: 0,
  planName: "Pro",
  status: "ACTIVE",
  trialEndsAt: null,
  ...over,
});

describe("planStanding", () => {
  it("reads each standing the way the web Subscriptions page does", () => {
    expect(planStanding(undefined, now)).toBe("NONE");
    expect(planStanding(plan({ lifetime: true }), now)).toBe("LIFETIME");
    expect(planStanding(plan({ currentPeriodEnd: "2027-01-01T00:00:00Z" }), now)).toBe("ACTIVE");
    expect(planStanding(plan({ currentPeriodEnd: "2026-12-01T00:00:00Z" }), now)).toBe("EXPIRED");
    expect(planStanding(plan({ currentPeriodEnd: "2026-12-20T00:00:00Z", trialEndsAt: "2026-12-20T00:00:00Z" }), now)).toBe("TRIAL");
    expect(planStanding(plan({ currentPeriodEnd: "2026-12-20T00:00:00Z", status: "PAST_DUE" }), now)).toBe("DUE");
    expect(planStanding(plan({ status: "PENDING" }), now)).toBe("UNPAID");
  });
});
