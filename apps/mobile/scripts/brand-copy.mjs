#!/usr/bin/env node
/**
 * A client's app is built from a temporary copy of this one (docs/NATIVE_BRANDING.md H2):
 *
 *   node scripts/brand-copy.mjs <slug> <new folder>
 *
 * Names and pictures come from `app.config.js` with `BRAND=<slug>`. What is left is fixed in
 * native code or in files that are part of our own app's update fingerprint, so it is changed
 * in the copy and never here: the addresses our Kotlin and Swift open, the "Sign in to…"
 * messages, the receipt sheet, `eas.json` and `.env`.
 *
 * It stops if a text it expects is gone, or a new one of our names has appeared.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(app, "../..");
const { readBrand } = createRequire(import.meta.url)("../brands/index.js");

/** What the build reads: this app, the shared code Metro bundles, and the page of the receipt sheet. */
const PARTS = ["apps/mobile", "packages/shared", "apps/web/public/receipt-sheet.html"];

/** How often each of our names stands in a file that ends up on the phone. */
const EXPECTED = {
  "NightPromptNotifier.kt": 1,
  "ReceiptCore.kt": 4,
  "ReceiptCore.swift": 4,
  "ReceiptSaveService.kt": 2,
  "receipt-sheet.html": 4,
};

const [slug, target] = process.argv.slice(2);
if (!slug || !target) throw new Error("Usage: node scripts/brand-copy.mjs <slug> <new folder>");
const brand = readBrand(slug);
const copy = resolve(target);
if (existsSync(copy) && readdirSync(copy).length) throw new Error(`${copy} is not empty.`);
if (`${copy}/`.replaceAll("\\", "/").startsWith(`${repo}/`.replaceAll("\\", "/"))) throw new Error("The copy must be outside the repository.");

const env = {
  BRAND: slug,
  EXPO_PUBLIC_API_URL: `https://${brand.host}`,
  EXPO_PUBLIC_CLIENT_HOST: brand.host,
  EXPO_PUBLIC_CLIENT_NAME: brand.name,
  ...(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ? { EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID } : {}),
  EXPO_PUBLIC_SITE_URL: `https://${brand.host}`,
};
// GitHub reads one variable a line, so a second line would be a variable of its own.
const broken = Object.keys(env).find((key) => /[\r\n]/.test(env[key]));
if (broken) throw new Error(`${broken} is more than one line.`);

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...PARTS], { cwd: repo, encoding: "utf8", maxBuffer: 1e8 })
  .split("\0")
  .filter((file) => file && existsSync(join(repo, file)));
for (const file of files) {
  mkdirSync(dirname(join(copy, file)), { recursive: true });
  copyFileSync(join(repo, file), join(copy, file));
}

const quoted = JSON.stringify(brand.name).slice(1, -1);
const inHtml = brand.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const NATIVE = [
  [/hostelpalika:\/\//g, `${brand.scheme}://`],
  [/https:\/\/hostelpalika\.com/g, `https://${brand.host}`],
  [/group\.com\.softmato\.hostelpalika/g, `group.${brand.package}`],
];
const rules = {
  html: [
    [/#0a8a4b/g, brand.color],
    [/'HostelPalika'/g, `'${quoted.replaceAll("'", "\\'")}'`],
    [/HostelPalika(?=<)/g, inHtml],
  ],
  kt: [...NATIVE, [/Sign in to HostelPalika/g, `Sign in to ${quoted.replaceAll("$", "\\$")}`]],
  swift: [...NATIVE, [/Sign in to HostelPalika/g, `Sign in to ${quoted}`]],
};

const changed = {};
for (const file of files) {
  const kind = file.split(".").pop();
  // `public/` is the web app's, which the site brands itself.
  if (!rules[kind] || file.startsWith("apps/mobile/public/")) continue;

  const text = readFileSync(join(copy, file), "utf8");
  let times = 0;
  const theirs = rules[kind].reduce((now, [ours, their]) => now.replace(ours, () => (times++, their)), text);
  // Class names and comments may keep our name; a text on the screen or an address may not.
  const left = theirs.split("\n").find((line) => !/^\s*(\/\/|\/?\*)/.test(line) && /"[^"]*(HostelPalika|hostelpalika(:|\.com))[^"]*"/.test(line.replaceAll(brand.host, "")));
  if (left) throw new Error(`${file} still names us: ${left.trim()}`);
  if (!times) continue;

  changed[file.split("/").pop()] = times;
  writeFileSync(join(copy, file), theirs);
}
if (JSON.stringify(changed, Object.keys(EXPECTED)) !== JSON.stringify(EXPECTED) || Object.keys(changed).length !== Object.keys(EXPECTED).length) {
  throw new Error(`Our names moved in the native code. Expected ${JSON.stringify(EXPECTED)}, found ${JSON.stringify(changed)}.`);
}

writeFileSync(join(copy, "apps/mobile/.env"), `${Object.entries(env).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join("\n")}\n`);
// `eas update` reads neither that file nor eas.json, so the release job's next steps get them too.
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(""));

// All clients share one Expo project, so the channel is what keeps their updates apart.
const eas = JSON.parse(readFileSync(join(copy, "apps/mobile/eas.json"), "utf8"));
for (const profile of Object.values(eas.build)) {
  profile.env = { ...profile.env, ...env };
  // Signed with the client's upload key, which Expo never holds (docs/MOBILE_RELEASE.md §8).
  profile.credentialsSource = "local";
  if (profile.channel) profile.channel = profile.channel === "production" ? slug : `${slug}-${profile.channel}`;
}
eas.submit.production.android.serviceAccountKeyPath = "./play-service-account.json";
writeFileSync(join(copy, "apps/mobile/eas.json"), `${JSON.stringify(eas, null, 2)}\n`);

console.log(`${brand.name}: ${files.length} files in ${copy}`);
