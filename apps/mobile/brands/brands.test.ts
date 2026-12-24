import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, it } from "vitest";

const load = createRequire(import.meta.url);
const { brandedConfig } = load("./index.js") as { brandedConfig: (config: object, slug: string) => Record<string, never> };
const ours = (load("../app.json") as { expo: object }).expo;

const brands = readdirSync(__dirname, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

it.each(brands)("%s has its own app, with none of our names in it", (slug) => {
  const { host, scheme } = load(join(__dirname, slug, "brand.json")) as { host: string; scheme: string };
  const theirs = JSON.stringify(brandedConfig(ours, slug));

  expect(scheme).toBe(slug); // where Google Drive sends them back (`backup.go`)
  // The demo's address is a name under our domain.
  expect(theirs.replaceAll(host, "")).not.toMatch(/hostelpalika|hostelproject|siddthecoder|b2b0ab97|assets\/images|#0a8a4b/i);
  expect(theirs).not.toMatch(/"\/(ref\/|inquiry|community\/)"/);
});

it("refuses a brand that is not there", () => {
  expect(() => brandedConfig(ours, "nobody")).toThrow("There is no brand");
  expect(() => brandedConfig(ours, "../src")).toThrow("not a brand's folder name");
});
