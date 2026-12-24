import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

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

const temp = mkdtempSync(join(tmpdir(), "brand-"));
afterAll(() => rmSync(temp, { force: true, recursive: true }));

const [slug] = brands;
const { host, name } = load(join(__dirname, slug, "brand.json")) as { host: string; name: string };
const run = (script: string, args: string[], env = {}) =>
  execFileSync(process.execPath, [join(__dirname, "../scripts", script), slug, ...args], { encoding: "utf8", env: { ...process.env, ...env }, stdio: "pipe" });

it("the copy hands its values to the release job's next steps", () => {
  const GITHUB_ENV = join(temp, "github-env");
  writeFileSync(GITHUB_ENV, "APP=x\n");
  const google = (id: string) => () => run("brand-copy.mjs", [join(temp, "copy")], { EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: id, GITHUB_ENV });

  expect(google("1.apps\nPATH=/tmp")).toThrow("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is more than one line.");
  google("1.apps")();
  expect(readFileSync(GITHUB_ENV, "utf8").trim().split("\n")).toEqual([
    "APP=x", `BRAND=${slug}`, `EXPO_PUBLIC_API_URL=https://${host}`, `EXPO_PUBLIC_CLIENT_HOST=${host}`, `EXPO_PUBLIC_CLIENT_NAME=${name}`,
    "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=1.apps", `EXPO_PUBLIC_SITE_URL=https://${host}`,
  ]);
}, 120_000);

it("an update goes out only with the client's address in every bundle", () => {
  const bundles = (android: string, ios: string) => {
    writeFileSync(join(temp, "metadata.json"), JSON.stringify({ fileMetadata: { android: { bundle: "a.hbc" }, ios: { bundle: "i.hbc" } } }));
    writeFileSync(join(temp, "a.hbc"), Buffer.from(`\0\xffRight${android}mitCache\0`, "latin1"));
    writeFileSync(join(temp, "i.hbc"), ios);
    return () => run("brand-check.mjs", [temp]);
  };

  expect(bundles(`https://${host}`, `https://${host}`)).not.toThrow();
  expect(bundles(`https://${host}`, "https://hostelpalika.com")).toThrow(`The ios update does not name https://${host}`);
  writeFileSync(join(temp, "metadata.json"), JSON.stringify({ fileMetadata: {} }));
  expect(() => run("brand-check.mjs", [temp])).toThrow("holds no update");
});
