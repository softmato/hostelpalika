import { describe, expect, it } from "vitest";

import { isOpenWhileSuspendedPath } from "@/components/hostel-suspension-gate";

// A suspended owner pays from Billing; if this stops matching, the card covers it and they are locked out.
describe("isOpenWhileSuspendedPath", () => {
  it("keeps Billing open, by slug or canonical path", () => {
    expect(isOpenWhileSuspendedPath("/study-sanjal-koteshwar/admin/billing")).toBe(true);
    expect(isOpenWhileSuspendedPath("/hostel-admin/billing")).toBe(true);
    expect(isOpenWhileSuspendedPath("/hostel-admin/billing/return")).toBe(true);
  });

  it("covers every other page", () => {
    expect(isOpenWhileSuspendedPath("/study-sanjal-koteshwar/admin/dashboard")).toBe(false);
    expect(isOpenWhileSuspendedPath("/hostel-admin/billing-history")).toBe(false);
    expect(isOpenWhileSuspendedPath("/resident/billing")).toBe(false);
  });
});
