import type { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { NativeBrandModel } from "@hostel/db/models/NativeBrand";
import { nativeShows, nativeStatus, type NativeStage } from "@hostel/shared/plans/native-brand";

/**
 * Native Branding as the rest of the site reads it (docs/NATIVE_BRANDING.md): whose brand
 * it is and whether it shows right now. Go: `platform/nativebrand/store.go`. The rows are
 * written by Go only.
 */
export type NativeBrandRow = {
  android?: { package?: string | null; storeUrl?: string | null };
  brand?: {
    color?: string;
    iconUrl?: string;
    logoAssetId?: Types.ObjectId | null;
    logoUrl?: string;
    name?: string;
    shortName?: string;
    supportEmail?: string;
    supportPhone?: string;
  };
  hostelId: Types.ObjectId;
  ios?: { bundleId?: string | null; storeUrl?: string | null };
  offAt?: Date | null;
  period?: { end?: Date | null };
  slug: string;
  stage: NativeStage;
  testers?: Types.ObjectId[];
  web?: { host?: string | null };
};

/** How long an old answer may be kept after a change. With the answer's own 30 s, Off shows within a minute. */
const TTL_MS = 30_000;

let kept: { at: number; rows: NativeBrandRow[] } | null = null;

/** For tests: the next read goes to the database. */
export function forgetNativeBrands() {
  kept = null;
}

/**
 * Every brand, kept in memory: one row per paying client, asked for on every request to a
 * client address. A failed read answers with the last good one.
 */
async function nativeBrands() {
  if (kept && Date.now() - kept.at < TTL_MS) return kept.rows;

  try {
    await connectToDatabase();
    kept = { at: Date.now(), rows: await NativeBrandModel.find({}).lean<NativeBrandRow[]>() };
  } catch (error) {
    if (!kept) throw error;
    kept.at = Date.now();
  }

  return kept.rows;
}

/** A main hostel's brand, or null. */
export async function nativeBrandOfHostel(main: string | Types.ObjectId) {
  const id = main.toString();

  return (await nativeBrands()).find((row) => row.hostelId.toString() === id) ?? null;
}

/** The brand at a web address, or null. The port and letter case do not matter. */
export async function nativeBrandAtHost(host: string) {
  const name = host.trim().toLowerCase().replace(/:\d*$/, "").replace(/\.$/, "");

  return (name && (await nativeBrands()).find((row) => row.web?.host === name)) || null;
}

/** The brand of an installed app, by its Android package or iPhone bundle id, or null. */
export async function nativeBrandOfApp(id: string) {
  return (id && (await nativeBrands()).find((row) => row.android?.package === id || row.ios?.bundleId === id)) || null;
}

const statusOf = (row: NativeBrandRow, now: Date) =>
  nativeStatus({ end: row.period?.end ?? null, offAt: row.offAt ?? null, stage: row.stage }, now);

/** Whether this reader sees the brand: everyone while it is live or in grace, only its testers in Preview. */
export function nativeBrandShowsTo(row: NativeBrandRow | null, readerId?: string | null, now = new Date()) {
  if (!row) return false;
  const { state } = statusOf(row, now);

  return state === "PREVIEW"
    ? Boolean(readerId && row.testers?.some((id) => id.toString() === readerId))
    : nativeShows(state);
}

/**
 * What anyone may know about a brand: `GET /public/brand`. Null is "no such portal", which is
 * also the answer while it is being set up. Grace reads as live, because only the owner is
 * told about it. A Preview brand gives strangers its state and nothing else, so the address
 * can still show a login page for its testers.
 */
export function publicBrand(row: NativeBrandRow | null, readerId?: string | null, now = new Date()) {
  if (!row) return null;
  const { state } = statusOf(row, now);
  if (state === "SETUP") return null;

  const { brand } = row;

  return {
    brand: nativeBrandShowsTo(row, readerId, now)
      ? {
          androidUrl: row.android?.storeUrl || null,
          color: brand?.color || null,
          host: row.web?.host || null,
          iconUrl: brand?.iconUrl || null,
          iosUrl: row.ios?.storeUrl || null,
          logoUrl: brand?.logoUrl || null,
          name: brand?.name ?? "",
          shortName: brand?.shortName || brand?.name || "",
          supportEmail: brand?.supportEmail || null,
          supportPhone: brand?.supportPhone || null,
        }
      : null,
    state: state === "GRACE" ? ("LIVE" as const) : state,
  };
}
