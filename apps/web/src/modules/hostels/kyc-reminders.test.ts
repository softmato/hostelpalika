import { describe, expect, it } from "vitest";

import { kycEmailDue } from "@/modules/hostels/kyc-reminders.service";

describe("kycEmailDue", () => {
  it("emails on day 1, 3 and then weekly, leaving the trial-ending days to their own mail (as Go's TestKycEmailDue)", () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, 1 + day, 6));
    const days = Array.from({ length: 93 }, (_, day) => day).filter((day) => kycEmailDue(at(0), at(day), at(17)));

    expect(days).toEqual([1, 3, 7, 21, 28, 35, 42, 49, 56, 63, 70, 77, 84]);
  });
});
