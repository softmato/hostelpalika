import { describe, expect, it } from "vitest";

import { type ClosedSince, closedPortals, expectSupportTab } from "@/lib/support-tab";

const OPEN = new Set(["a"]);
const NONE = new Set<string>();

describe("closedPortals", () => {
  it("calls a portal closed only once its tab stays gone", () => {
    const since: ClosedSince = new Map();

    expect(closedPortals(since, ["a"], OPEN, 0)).toEqual([]);
    expect(closedPortals(since, ["a"], NONE, 3_000)).toEqual([]);
    expect(closedPortals(since, ["a"], NONE, 17_000)).toEqual([]);
    expect(closedPortals(since, ["a"], NONE, 18_000)).toEqual(["a"]);
  });

  it("lets a reload through", () => {
    const since: ClosedSince = new Map();

    closedPortals(since, ["a"], NONE, 0);
    closedPortals(since, ["a"], OPEN, 9_000);
    expect(closedPortals(since, ["a"], NONE, 20_000)).toEqual([]);
  });

  it("waits for a portal that is still opening, then watches it as any other", () => {
    const since: ClosedSince = new Map();

    expectSupportTab(since, "a", 0);
    expect(closedPortals(since, ["a"], NONE, 60_000)).toEqual([]);
    closedPortals(since, ["a"], OPEN, 61_000);
    closedPortals(since, ["a"], NONE, 62_000);
    expect(closedPortals(since, ["a"], NONE, 77_000)).toEqual(["a"]);

    // Never came up at all (a blocked popup nobody clicked).
    expectSupportTab(since, "b", 0);
    expect(closedPortals(since, ["b"], NONE, 135_000)).toEqual(["b"]);
  });
});
