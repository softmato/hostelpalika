#!/usr/bin/env node
/**
 * Which apps a press of the Release button is for (`.github/workflows/release-app.yml`):
 *
 *   node scripts/release-plan.mjs <all | hostelpalika | client name>   → ["hostelpalika","demoresidency"]
 *
 * "all" is ours and every client folder whose brand is running. One that is still being set up, or
 * has ended, is only released by name.
 */
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = process.env.SITE_URL ?? "https://hostelpalika.com";
const folder = resolve(dirname(fileURLToPath(import.meta.url)), "../brands");
const { readBrand } = createRequire(import.meta.url)("../brands/index.js");

const who = (process.argv[2] ?? "").trim().toLowerCase();
const clients = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

async function runs(slug) {
  const answer = await fetch(`${SITE}/api/v1/public/brand?app=${readBrand(slug).package}`).catch(() => null);
  if (answer?.status === 404) return false;
  // The server cannot say: an update too many harms nobody, one too few is missed.
  if (!answer?.ok) return true;

  return (await answer.json()).data.state !== "ENDED";
}

let apps;
if (who === "all") {
  const running = await Promise.all(clients.map(runs));
  apps = ["hostelpalika", ...clients.filter((_, at) => running[at])];
} else if (who === "hostelpalika" || clients.includes(who)) {
  apps = [who];
} else {
  throw new Error(`"${who}" is not an app. Use all, hostelpalika, ${clients.join(", ")}.`);
}

console.log(JSON.stringify(apps));
