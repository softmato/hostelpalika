#!/usr/bin/env node
/**
 * Makes a client app's upload key, once in its life (docs/MOBILE_RELEASE.md §8):
 *
 *   node apps/mobile/scripts/brand-key.mjs <client> <offline folder>
 *
 * Two files land in the folder and nowhere else: `<client>-upload.jks`, the key, and
 * `<client>-signing.json`, the key with its password, which goes into GitHub's secret
 * `<CLIENT>_SIGNING`. Its `keystorePassword` also opens the app files the Release button leaves
 * on GitHub. Keep the folder offline. Needs `keytool`, which comes with Java.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const { readBrand } = createRequire(import.meta.url)("../brands/index.js");

const [slug, folder] = process.argv.slice(2);
if (!slug || !folder) throw new Error("Usage: node apps/mobile/scripts/brand-key.mjs <client> <offline folder>");
const brand = readBrand(slug);
if (`${resolve(folder)}/`.replaceAll("\\", "/").startsWith(`${repo}/`.replaceAll("\\", "/"))) throw new Error("The key must stay outside the repository.");
const key = resolve(folder, `${slug}-upload.jks`);
const signing = resolve(folder, `${slug}-signing.json`);
// Google takes updates only from the first key, so a second one must never replace it.
if (existsSync(key) || existsSync(signing)) throw new Error(`${slug} already has its key in ${resolve(folder)}.`);

const password = randomBytes(24).toString("hex");
const keytool = (...args) => execFileSync("keytool", [...args, "-keystore", key, "-storepass:env", "KEY_PASSWORD"], { encoding: "utf8", env: { ...process.env, KEY_PASSWORD: password }, stdio: ["ignore", "pipe", "ignore"] });
keytool("-genkeypair", "-alias", "upload", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10950", "-storetype", "PKCS12", "-dname", `CN=${brand.package}, O=Softmato, C=NP`);
writeFileSync(signing, JSON.stringify({ keystore: readFileSync(key).toString("base64"), keystorePassword: password, keyAlias: "upload", keyPassword: password }));

const prints = keytool("-list", "-v", "-alias", "upload").match(/SHA(1|256): [0-9A-F:]+/g);
console.log([`${brand.name} (${brand.package})`, ...prints, "", "Put it in GitHub (PowerShell):", `  Get-Content -Raw "${join(resolve(folder), `${slug}-signing.json`)}" | gh secret set ${slug.toUpperCase()}_SIGNING --repo softmato/hostelpalika`].join("\n"));
