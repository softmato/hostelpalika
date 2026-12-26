import type { Types } from "mongoose";
import { headers } from "next/headers";

import { BRAND_HOST_HEADER } from "@/lib/client-brand";
import { connectToDatabase } from "@/lib/db";
import { AdmissionFormLinkModel } from "@hostel/db/models/AdmissionFormLink";
import { CookAccountModel } from "@hostel/db/models/CookAccount";
import { GuardianAccessModel } from "@hostel/db/models/GuardianAccess";
import { HostelModel } from "@hostel/db/models/Hostel";
import { NativeBrandModel } from "@hostel/db/models/NativeBrand";
import { PaymentIntentModel } from "@hostel/db/models/PaymentIntent";
import { ResidentJoinLinkModel } from "@hostel/db/models/ResidentJoinLink";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import { isOurHost } from "@hostel/shared/brand/our-hosts";
import type { BillingCycle } from "@hostel/shared/plans/catalog";
import { hasNativePart, type NativePart, nativeShows, nativeStatus, type NativePrice, type NativeStage } from "@hostel/shared/plans/native-brand";

/**
 * Native Branding as the rest of the site reads it (docs/NATIVE_BRANDING.md): whose brand
 * it is and whether it shows right now. Go: `platform/nativebrand/store.go`. The rows are
 * written by Go, except a paid period (`native-billing.service.ts`).
 */
export type NativeBrandRow = {
  agreement?: { refCode?: string | null; signedAt?: Date | null; signerName?: string | null };
  android?: { certificates?: string[]; package?: string | null; storeUrl?: string | null };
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
  mail?: { domain?: string | null; status?: "ACTIVE" | "BROKEN" | "PENDING" };
  offAt?: Date | null;
  openAt?: Date | null;
  approvedAt?: Date | null;
  period?: { cycle?: BillingCycle | null; end?: Date | null; payBy?: Date | null; start?: Date | null };
  /** Of its package, beside the web portal; none written = all of them. */
  parts?: NativePart[] | null;
  /** What this client agreed. */
  price?: NativePrice;
  slug: string;
  stage: NativeStage;
  testers?: Types.ObjectId[];
  /** When its testers may try it. No end: for as long as it is in Preview. */
  testing?: { end?: Date | null; start?: Date | null } | null;
  web?: { host?: string | null; status?: "ACTIVE" | "BROKEN" | "PENDING" };
};

/** How long an old answer may be kept after a change. With the answer's own 30 s, Off shows within a minute. */
const TTL_MS = 30_000;

let kept: { at: number; rows: NativeBrandRow[] } | null = null;
const families = new Map<string, { at: number; ids: Set<string> }>();

/** The next read goes to the database: after a write here, and in tests. */
export function forgetNativeBrands() {
  kept = null;
  families.clear();
}

/**
 * Every brand, kept in memory: one row per paying client, asked for on every request to a
 * client address. A failed read answers with the last good one.
 */
export async function nativeBrands() {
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

/**
 * The brand at a web address, or null. The port and letter case do not matter. Our own addresses
 * are nobody's without asking: `/get-app` and the like must answer while the database is down.
 */
export async function nativeBrandAtHost(host: string) {
  const name = host.trim().toLowerCase().replace(/:\d*$/, "").replace(/\.$/, "");

  return isOurHost(name) ? null : ((await nativeBrands()).find((row) => row.web?.host === name) ?? null);
}

/** The client whose address this request came in on, whatever the brand's state, or null on ours. */
export async function nativeBrandOnRequest(headers: Headers) {
  return nativeBrandAtHost(headers.get(BRAND_HOST_HEADER) || headers.get("host") || "");
}

/** The one answer to an account that has nothing to do on a client's address. Go: `nativebrand.Refusal`. */
export class NotHereError extends Error {
  readonly errorCode = "ACCOUNT_NOT_HERE";
  readonly status = 403;

  constructor(row: NativeBrandRow, now = new Date()) {
    // Before the brand is live its name is not told to strangers.
    const name = nativeShows(statusOf(row, now).state) && row.brand?.name;
    super(`This account is not with ${name || "this hostel"}.`);
  }
}

/** The client whose address the running route was asked on; null on ours, and outside a request (jobs). */
export async function nativeBrandHere() {
  let asked: Awaited<ReturnType<typeof headers>>;
  try {
    asked = await headers(); // throws at once outside a request, so no `.catch`
  } catch {
    return null;
  }

  return nativeBrandOnRequest(asked);
}

/** A client's address opens no new accounts: theirs come from the hostel. */
export async function assertOurAddress() {
  const row = await nativeBrandHere();

  if (row) throw new NotHereError(row);
}

/** A main hostel and its branches. A new branch is let in within the TTL. */
export async function brandFamily(main: string) {
  const last = families.get(main);
  if (last && Date.now() - last.at < TTL_MS) return last.ids;

  await connectToDatabase();
  const branches = await HostelModel.find({ isDeleted: { $ne: true }, parentHostelId: main }).select("_id").lean<{ _id: Types.ObjectId }[]>();
  const ids = new Set([main, ...branches.map((branch) => branch._id.toString())]);
  families.set(main, { at: Date.now(), ids });

  return ids;
}

/**
 * Which of an account's hostels it may use on this request: on our own address all of them,
 * on a client's only the client's hostel and its branches, and `NotHereError` when it has
 * none there. A brand can only take access away. Go: `Store.Here`.
 */
export async function hostelsHere(hostelIds: string[]) {
  const row = await nativeBrandHere();

  return row ? hostelsOfBrand(row, hostelIds) : hostelIds;
}

/** The same for one brand, whatever address this is. */
export async function hostelsOfBrand(row: NativeBrandRow, hostelIds: string[]) {
  const ids = await brandFamily(row.hostelId.toString());
  const here = hostelIds.filter((id) => ids.has(id));
  if (!here.length) throw new NotHereError(row);

  return here;
}

/** The client a hostel belongs to, while its brand shows and its address works; or null. */
async function shownBrandOf(hostelId: string) {
  for (const row of await nativeBrands()) {
    if (nativeBrandOpens(row) && nativeBrandShows(row) && (await brandFamily(row.hostelId.toString())).has(hostelId)) return row;
  }

  return null;
}

/**
 * Where each kind of link keeps what it carries. Longest first.
 *
 * ponytail: an activation code is not here. It is eight letters, and this must not say which
 * ones exist; the page on our site still takes it. Go: `oldLinks`.
 */
const OLD_LINKS: [prefix: string, of: (token: string) => Promise<{ hostelId?: Types.ObjectId } | null>][] = [
  ["/join/apply/", (token) => AdmissionFormLinkModel.findOne({ token }).select("hostelId").lean<{ hostelId: Types.ObjectId } | null>().exec()],
  ["/join/", (token) => ResidentJoinLinkModel.findOne({ token }).select("hostelId").lean<{ hostelId: Types.ObjectId } | null>().exec()],
  ["/pay/", (reference) => PaymentIntentModel.findOne({ reference }).select("hostelId").lean<{ hostelId: Types.ObjectId } | null>().exec()],
  ["/cook-invite/", (invitationToken) => CookAccountModel.findOne({ invitationToken }).select("hostelId").lean<{ hostelId: Types.ObjectId } | null>().exec()],
  ["/guardian-invite/", (invitationToken) => GuardianAccessModel.findOne({ invitationToken }).select("hostelId").lean<{ hostelId: Types.ObjectId } | null>().exec()],
];

/** The client whose hostel a link to our site is about: made before the hostel had an address of its own (G3). */
export async function nativeBrandOfLink(link: string) {
  if (!(await nativeBrands()).length) return null;

  const [prefix, of] = OLD_LINKS.find(([start]) => link.startsWith(start) && link.length > start.length) ?? [];
  const hostelId = prefix && of ? (await of(link.slice(prefix.length)))?.hostelId : null;

  return hostelId ? shownBrandOf(hostelId.toString()) : null;
}

/** The client this person belongs to, to offer them its address; null on that address itself. */
export async function nativeBrandToOffer(hostelIds: string[]) {
  if (await nativeBrandHere()) return null;

  for (const id of hostelIds) {
    const row = await shownBrandOf(id);
    if (row) return row;
  }

  return null;
}

/** The brand of an installed app, by its Android package or iPhone bundle id, or null. */
export async function nativeBrandOfApp(id: string) {
  return (id && (await nativeBrands()).find((row) => row.android?.package === id || row.ios?.bundleId === id)) || null;
}

const statusOf = (row: NativeBrandRow, now: Date) =>
  nativeStatus({ end: row.period?.end ?? null, offAt: row.offAt ?? null, open: Boolean(row.openAt), payBy: row.period?.payBy ?? null, stage: row.stage }, now);

export const nativeBrandState = (row: NativeBrandRow, now = new Date()) => statusOf(row, now).state;

/** Whether everyone sees it: live or in grace. */
export const nativeBrandShows = (row: NativeBrandRow, now = new Date()) => nativeShows(statusOf(row, now).state);

/**
 * Whether the client's address was seen to answer: a new one waits for its DNS record and
 * certificate, and until then its links stay on ours. Go: `Row.Opens`.
 */
export const nativeBrandOpens = (row: NativeBrandRow) => Boolean(row.web?.host) && row.web?.status === "ACTIVE";

/** The days to try it have passed, and it waits for the rest of the setup. Go: `Row.TestOver`. */
export const nativeTestOver = (row: NativeBrandRow, now = new Date()) => row.stage === "PREVIEW" && Boolean(row.testing?.end && now > row.testing.end);

/** Whether this reader sees the brand: everyone while it is live or in grace, only its testers in Preview, until their days are over. */
export function nativeBrandShowsTo(row: NativeBrandRow | null, readerId?: string | null, now = new Date()) {
  if (!row) return false;
  const { state } = statusOf(row, now);

  return state === "PREVIEW"
    ? !nativeTestOver(row, now) && Boolean(readerId && row.testers?.some((id) => id.toString() === readerId))
    : nativeShows(state);
}

/**
 * What anyone may know about a brand: `GET /public/brand`. Null is "no such portal", which is
 * also the answer while it is being set up. Grace reads as live, because only the owner is
 * told about it. A Preview brand gives strangers its state and nothing else, so the address
 * can still show a login page for its testers. The address that works is said in every state:
 * their app has to follow it there also while the brand is off.
 */
export function publicBrand(row: NativeBrandRow | null, readerId?: string | null, now = new Date()) {
  if (!row) return null;
  const { state } = statusOf(row, now);
  if (state === "SETUP") return null;

  const { android, brand } = row;

  return {
    // Said in Preview too: Android asks as a stranger, and testers' links have to open their app.
    ...(android?.package && android.certificates?.length ? { androidApp: { certificates: android.certificates, package: android.package } } : {}),
    brand: nativeBrandShowsTo(row, readerId, now)
      ? {
          androidUrl: (hasNativePart(row.parts, "android") && row.android?.storeUrl) || null,
          color: brand?.color || null,
          // Also where an app from before the answer's own `host` reads it.
          host: nativeBrandOpens(row) ? row.web!.host! : null,
          iconUrl: brand?.iconUrl || null,
          iosUrl: row.ios?.storeUrl || null,
          logoUrl: brand?.logoUrl || null,
          name: brand?.name ?? "",
          shortName: brand?.shortName || brand?.name || "",
          supportEmail: brand?.supportEmail || null,
          supportPhone: brand?.supportPhone || null,
          // Said only when it is false: their package has no phone web app, so nothing offers one.
          ...(hasNativePart(row.parts, "webApp") ? {} : { webApp: false }),
        }
      : null,
    ...(nativeBrandOpens(row) ? { host: row.web!.host! } : {}),
    state: nativeShows(state) ? ("LIVE" as const) : state,
  };
}

/**
 * A hostel that leaves takes its own name off with it, and owes nothing for a period it
 * never had. A restored hostel gets it back from our switch, not by itself. Go: `endNative`.
 */
export async function endNativeBranding(hostelId: Types.ObjectId, now = new Date()) {
  const reason = "The hostel left HostelPalika.";
  const ended = await NativeBrandModel.updateOne({ hostelId, offAt: null }, { $set: { offAt: now, offReason: reason } });

  if (!ended.modifiedCount) return;

  forgetNativeBrands();
  await SubscriptionInvoiceModel.updateMany(
    { hostelId, kind: "NATIVE", status: "OPEN" },
    { $set: { status: "VOID", voidReason: reason, voidedAt: now } },
  );
}
