import { describe, expect, it } from "vitest";

import { DEFAULT_PLANS } from "@/lib/platform-config/plans.defaults";
import { serviceUnlocked } from "@/modules/billing/plan-limits";
import {
  addonLines,
  addonPrice,
  addonsFor,
  invoiceLines,
  nameWithAddons,
  nameWithoutAddons,
  settleAddons,
  type HeldAddon,
} from "@hostel/shared/plans/addons";

const SLUG = "public-page-branding";
const now = new Date("2026-12-14T06:00:00Z");
const days = (count: number) => new Date(now.getTime() + count * 86_400_000);
const on: HeldAddon = { on: true, paidAt: null, slug: SLUG, until: null };
const bill = (months: number, runningEnd: Date | null = null) => ({ months, now, runningEnd });

describe("plan add-ons", () => {
  it("sells branding to Go and Pro, never to Max, at 2,500 a year", () => {
    expect(addonsFor(DEFAULT_PLANS, "go").map((row) => row.slug)).toContain(SLUG);
    expect(addonsFor(DEFAULT_PLANS, "pro").map((row) => row.slug)).toContain(SLUG);
    expect(addonsFor(DEFAULT_PLANS, "max")).toEqual([]);
    expect([1, 6, 12].map((months) => addonPrice(2500, months))).toEqual([208, 1250, 2500]);
  });

  it("charges the running days only when they are not paid for", () => {
    const amount = (held: HeldAddon, months: number, end: Date | null) =>
      addonLines(DEFAULT_PLANS, "go", [held], bill(months, end))[0]?.amount;
    const paid = { ...on, paidAt: now };

    expect(amount({ ...on, on: false }, 12, null)).toBeUndefined();
    expect(amount(on, 12, null)).toBe(2500);
    expect(amount(on, 12, days(73))).toBe(3000);
    expect(amount(paid, 12, days(73))).toBe(2500);
    expect(amount({ ...paid, until: days(0.5) }, 12, days(73.5))).toBe(3000);
  });

  it("bills a running plan for what is left, and nothing once paid", () => {
    const between = { ...bill(0, days(146)), between: true };

    expect(addonLines(DEFAULT_PLANS, "go", [on], between)[0].amount).toBe(1000);
    expect(addonLines(DEFAULT_PLANS, "go", [{ ...on, paidAt: now }], between)).toEqual([]);
  });

  it("names and itemises the bill, and gives the plan its own name back", () => {
    const addons = [{ amount: 208, name: "Custom Branding", slug: SLUG }];

    expect(nameWithAddons("Go", addons)).toBe("Go + Custom Branding");
    expect(nameWithoutAddons("Go + Custom Branding", addons)).toBe("Go");
    expect(nameWithoutAddons("Go", [])).toBe("Go");
    expect(invoiceLines({ addons, amount: 1207, planName: "Go + Custom Branding" }, "Monthly")).toEqual([
      { amount: 999, description: "Go — Monthly" },
      { amount: 208, description: "Custom Branding — plan add-on" },
    ]);
    expect(invoiceLines({ addons, amount: 208, planName: "Custom Branding" }, "Add-on")).toHaveLength(1);
    expect(invoiceLines({ addons: [], amount: 999, planName: "Go" }, "Monthly")).toBeUndefined();
  });

  it("unlocks while the plan runs, and ends with the period a later bill leaves it out of", () => {
    const billed = [{ amount: 208, name: "Custom Branding", slug: SLUG }];
    const go = (addons: HeldAddon[], end: Date) => ({ addons, currentPeriodEnd: end, planId: "go" });
    const open = (addons: HeldAddon[], end: Date, at = now) => serviceUnlocked(DEFAULT_PLANS, go(addons, end), SLUG, at);

    const paid = settleAddons([on], billed, { now, periodEnd: null, until: null });
    expect(open([on], days(30))).toBe(false);
    expect(open(paid, days(30))).toBe(true);
    // Lasts as long as the plan does, however it was extended; gone once it lapses.
    expect(open(paid, days(400), days(399))).toBe(true);
    expect(open(paid, days(30), days(31))).toBe(false);

    const left = settleAddons(paid, [], { now, periodEnd: days(30), until: null });
    expect(open(left, days(60), days(29))).toBe(true);
    expect(open(left, days(60), days(31))).toBe(false);
    // Another add-on's own bill leaves this one alone.
    expect(settleAddons(paid, [], { between: true, now, periodEnd: days(30), until: null })).toEqual(paid);
  });
});
