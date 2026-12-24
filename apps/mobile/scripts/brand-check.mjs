#!/usr/bin/env node
/**
 * The last look before a client's update goes out (docs/NATIVE_BRANDING.md §8):
 *
 *   node scripts/brand-check.mjs <slug> <exported folder>
 *
 * A bundle made without the client's values is our own app, and would turn theirs into ours on
 * every phone. So each one that `eas update` is about to publish has to name their address.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { readBrand } = createRequire(import.meta.url)("../brands/index.js");

const [slug, folder] = process.argv.slice(2);
if (!slug || !folder) throw new Error("Usage: node scripts/brand-check.mjs <slug> <exported folder>");
const address = `https://${readBrand(slug).host}`;

// The list `eas update` publishes from.
const updates = Object.entries(JSON.parse(readFileSync(join(folder, "metadata.json"), "utf8")).fileMetadata);
if (!updates.length) throw new Error(`${folder} holds no update.`);
for (const [platform, { bundle }] of updates) {
  if (!readFileSync(join(folder, bundle)).includes(address)) throw new Error(`The ${platform} update does not name ${address}. Nothing was published.`);
}

console.log(`${updates.map(([platform]) => platform).join(" and ")}: ${address}`);
