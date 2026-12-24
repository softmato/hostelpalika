import { describe, expect, it } from "vitest";

import { DEFAULT_NATIVE_PRICE, nativePackagePrice } from "@hostel/shared/plans/native-brand";

import { DEFAULT_SITE_CONFIG } from "./site-config.defaults";
import { nativeListProblem, plansSchema } from "./site-config.validation";

/** Go proves the same cases: `plans.TestNativePackages`. */
describe("the Native Branding price list", () => {
  const list = DEFAULT_NATIVE_PRICE;
  const portal = nativePackagePrice(list, []);

  it.each([
    ["the shipped one", {}, true],
    ["a web portal at one rupee a year", { annual: list.annual - portal.annual + 1 }, true],
    ["a web portal with a free year", { annual: list.annual - portal.annual }, false],
    ["a web portal without a setup fee", { setup: list.setup - portal.setup }, true],
    ["less setup fee than its parts", { setup: list.setup - portal.setup - 1 }, false],
  ])("%s", (_name, change, fine) => {
    expect(nativeListProblem({ ...list, ...change }) === null).toBe(fine);
  });

  it("is still read when an old one breaks the rule, with the plans beside it", () => {
    const old = { ...DEFAULT_SITE_CONFIG.plans, native: { ...list, annual: list.annual - portal.annual } };

    expect(plansSchema.safeParse(old).success).toBe(true);
  });
});
