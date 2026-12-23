#!/usr/bin/env node
/**
 * Fails when HostelPalika's own app fingerprint moves (docs/NATIVE_BRANDING.md B1).
 *
 * The fingerprint is the app's `runtimeVersion`: once it changes, the apps already on
 * people's phones stop getting updates until they install a new store build
 * (docs/MOBILE_RELEASE.md §3.3). So a change to it must be meant, never a side effect.
 *
 *   npm run mobile:fingerprint              # compare with scripts/fingerprint.json
 *   npm run mobile:fingerprint -- --write   # save the new one, together with a new build
 *
 * The number is not the one EAS prints: it leaves out what a clean checkout cannot have
 * (`google-services.json`, the real Google client id) and reads Windows line endings as
 * Unix ones, so a laptop and CI agree.
 *
 * The npm script lives in the ROOT package.json on purpose. This app's own `scripts`,
 * `eas.json` and `.gitignore` are part of the fingerprint: a line added there moves it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const saved = resolve(root, "scripts/fingerprint.json");
const { createFingerprintAsync } = createRequire(resolve(root, "package.json"))("expo/fingerprint");

// Our own app: no brand, no web export, and the same inputs on every machine.
delete process.env.BRAND;
delete process.env.EXPO_PWA;
delete process.env.GOOGLE_SERVICES_JSON;
process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID = "0-check.apps.googleusercontent.com";

const TEXT = /(\.(js|cjs|mjs|json|ts|kt|kts|java|swift|xml|gradle|properties|podspec|pro|h|m|mm|cpp|md|txt)|\.gitignore)$/;

async function fingerprint(platform) {
  const { hash, sources } = await createFingerprintAsync(root, {
    fileHookTransform: (source, chunk) =>
      chunk && source.type === "file" && TEXT.test(source.filePath)
        ? Buffer.from(chunk.toString("latin1").replaceAll("\r", ""), "latin1")
        : chunk,
    // android/ and ios/ are generated, as in expo-updates' own createFingerprintAsync.
    ignorePaths: ["android/**/*", "ios/**/*", "google-services.json"],
    platforms: [platform],
    silent: true,
  });
  return { hash, sources: Object.fromEntries(sources.map((s) => [s.filePath ?? s.id, s.hash])) };
}

const [android, ios] = await Promise.all([fingerprint("android"), fingerprint("ios")]);
const now = { android, ios };

if (process.argv.includes("--write")) {
  writeFileSync(saved, `${JSON.stringify(now, null, 1)}\n`);
  console.log(`Saved: android ${now.android.hash}, ios ${now.ios.hash}`);
  process.exit(0);
}

const before = JSON.parse(readFileSync(saved, "utf8"));
let moved = false;

for (const platform of ["android", "ios"]) {
  if (before[platform].hash === now[platform].hash) {
    console.log(`${platform}: unchanged (${now[platform].hash})`);
    continue;
  }
  moved = true;
  const [was, is] = [before[platform].sources, now[platform].sources];
  const names = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((name) => was[name] !== is[name]);
  console.error(`${platform}: MOVED. ${names.join(", ") || "the order of its parts"}`);
}

if (moved) {
  console.error(
    "\nInstalled HostelPalika apps would stop getting updates. Undo the change above, or, if a new" +
      "\nstore build is really meant, run `npm run mobile:fingerprint -- --write` and commit the file.",
  );
  process.exit(1);
}
