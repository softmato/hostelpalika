import { describe, expect, it } from "vitest";

import { rechargedTo } from "@/lib/admin-home";

describe("rechargedTo", () => {
  const before = "2026-12-18T18:14:59.999Z";
  const after = "2027-01-17T18:14:59.999Z";

  it("shows a later end", () => expect(rechargedTo(before, after, true)).toBe(after));
  it("only remembers the first sight", () => expect(rechargedTo(null, after, true)).toBeNull());
  it("stays quiet for the same or an earlier end", () => {
    expect(rechargedTo(after, after, true)).toBeNull();
    expect(rechargedTo(after, before, true)).toBeNull();
  });
  it("stays quiet when not showable (free month, not ACTIVE)", () =>
    expect(rechargedTo(before, after, false)).toBeNull());
});
