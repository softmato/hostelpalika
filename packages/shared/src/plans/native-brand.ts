/**
 * When a Native Brand shows (docs/NATIVE_BRANDING.md §4). Worked out from the dates each
 * time it is asked for, so no job has to run on time. Go's copy is
 * `internal/platform/nativebrand/state.go`; both pass `testdata/vectors/native-brand.json`.
 */
import { PLATFORM_SITE_URL } from "../brand/brand";
import { bsMonthsEnd, hostelDayEnd } from "../calendar/bs";

/** Days after the end that the brand still shows. They count inside the next period. */
export const NATIVE_GRACE_DAYS = 3;
/** Days after Off when the client's own app only says "We have moved". */
export const NATIVE_ENDED_AFTER_DAYS = 30;

/** Whole rupees. The list price is in the Plans config; what a client agreed is saved on its brand. */
export type NativePrice = { annual: number; halfYearly: number; monthly: number; setup: number };

/**
 * What a hostel may add to its web portal, which every package has. A client's own are on its
 * brand (`parts`); none written there = sold before packages, so it has them all.
 */
export const NATIVE_PARTS = ["webApp", "android", "mail"] as const;
export type NativePart = (typeof NATIVE_PARTS)[number];

export const NATIVE_PORTAL_NAME = "Web portal";
export const NATIVE_PART_NAMES: Record<NativePart, string> = {
  android: "Android app",
  mail: "Own mail domain",
  webApp: "iPhone web app",
};

/**
 * What we run behind every package, free of charge for now (owner, 2026-12-24). To sell a bigger
 * one, such as a server of their own, make that a part: `NATIVE_PARTS` has the prices.
 */
export const NATIVE_INCLUDED = [
  { icon: "server", name: "Server", note: "In Kathmandu. We look after it." },
  { icon: "layers", name: "Database", note: "For your residents, rooms and bills." },
  { icon: "folder-open", name: "File storage", note: "For photos, papers and receipts." },
  { icon: "archive", name: "Backup", note: "A locked copy every night." },
  { icon: "lock-closed", name: "Security", note: "Https on your address, renewed for you." },
  { icon: "refresh", name: "Updates", note: "New features as we make them." },
] as const;
export const NATIVE_INCLUDED_NAMES = NATIVE_INCLUDED.map((one) => one.name).join(", ");

/** The list: every part together, and how much of that each part is. The web portal is the rest. */
export type NativeList = NativePrice & { parts: Record<NativePart, NativePrice> };

export const DEFAULT_NATIVE_PRICE: NativeList = {
  annual: 100_000,
  halfYearly: 55_000,
  monthly: 10_000,
  parts: {
    android: { annual: 35_000, halfYearly: 19_250, monthly: 3_500, setup: 15_000 },
    mail: { annual: 10_000, halfYearly: 5_500, monthly: 1_000, setup: 5_000 },
    webApp: { annual: 15_000, halfYearly: 8_250, monthly: 1_500, setup: 5_000 },
  },
  setup: 35_000,
};

export const hasNativePart = (parts: readonly string[] | null | undefined, part: NativePart) => !parts || parts.includes(part);

/** The parts of a package in the order they are shown. */
export const nativePartsOf = (parts: readonly string[] | null | undefined) => NATIVE_PARTS.filter((part) => hasNativePart(parts, part));

/** What a package costs: everything, less the parts left out. Go: `plans.NativeList.Package`. */
export function nativePackagePrice(list: NativeList, parts: readonly string[] | null | undefined): NativePrice {
  const without = NATIVE_PARTS.filter((part) => !hasNativePart(parts, part));
  const of = (key: keyof NativePrice) => Math.max(0, without.reduce((sum, part) => sum - list.parts[part][key], list[key]));

  return { annual: of("annual"), halfYearly: of("halfYearly"), monthly: of("monthly"), setup: of("setup") };
}

export const nativePackageNames = (parts: readonly string[] | null | undefined) =>
  [NATIVE_PORTAL_NAME, ...nativePartsOf(parts).map((part) => NATIVE_PART_NAMES[part])];

/** A package in a few words, for a list. */
export function nativePackageLabel(parts: readonly string[] | null | undefined) {
  return nativePartsOf(parts).length === NATIVE_PARTS.length ? "Everything" : nativePackageNames(parts).join(", ");
}

/**
 * Where the portal lives, at the same price: on the hostel's own domain, or on a name of ours
 * (himal.hostelpalika.com), which needs no DNS record of theirs and no certificate.
 */
export const NATIVE_ADDRESSES = ["own", "ours"] as const;
export type NativeAddress = (typeof NATIVE_ADDRESSES)[number];
/** As platform staff read it. Go: `nativebranding.addressWords`. */
export const NATIVE_ADDRESS_NAMES: Record<NativeAddress, string> = { ours: "a name under hostelpalika.com", own: "their own domain" };
/** Whether a client's address is a name of ours. */
export const isOurNativeAddress = (host: string) => host.endsWith(`.${new URL(PLATFORM_SITE_URL).hostname}`);

/** The package as platform staff read it under a lead. Go: `plans.NativeList.Lead`. */
export function nativeLeadPackage(list: NativeList, parts: readonly string[], cycle: NativeCycle) {
  const price = nativePackagePrice(list, parts);
  const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;

  return `Package: ${nativePackageNames(parts).join(", ")}\nPrice: setup ${rupees(price.setup)}, then ${rupees(price[cycle])} for ${NATIVE_CYCLE_NAMES[cycle]}`;
}

export const NATIVE_CYCLE_NAMES = { annual: "1 year", halfYearly: "6 months", monthly: "1 month" } as const;
export type NativeCycle = keyof typeof NATIVE_CYCLE_NAMES;

/** The longest name a client's app and mail can have. */
export const NATIVE_NAME_MAX = 40;

/** What a hostel put together: on the public page, or in its portal, from where it is sent to us. */
export type NativePackage = { address: NativeAddress; color: string; cycle: NativeCycle; name: string; parts: NativePart[] };
/** The one that waits with us. Go: `nativebranding/request.go`. */
export type NativeRequest = NativePackage & { message: string; sentAt: string };

/** One of them as superadmin sees it, with who to call. `id` is its row in the Feedback inbox. */
export type NativeAsked = { contact: { name: string; phone: string }; hostel: { id: string; name: string }; id: string; package: Omit<NativeRequest, "sentAt">; sentAt: string };

/** The first word of a hostel's name, as an app id can hold it: where a client's short name starts from. */
export const nativeShortName = (name: string) => (name.toLowerCase().match(/[a-z][a-z0-9]*/)?.[0] ?? "").slice(0, 31);

const PACKAGE_FILE = "hostelpalika-native-package";

/** A package as a file, for somebody whose hostel is not here yet. No price in it: that is ours to say, on the day it is sent. */
export function nativePackageFile({ address, color, cycle, name, parts }: NativePackage) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "hostel";

  return { name: `${slug}-native-branding.json`, text: JSON.stringify({ kind: PACKAGE_FILE, name, color, address, parts, cycle }, null, 2) };
}

/** What such a file says, or null when it is not one. Anybody can have edited it, so nothing else in it is used. */
export function readNativePackageFile(text: string): NativePackage | null {
  try {
    const { address, color, cycle, kind, name, parts } = JSON.parse(text) as Record<string, unknown>;
    if (kind !== PACKAGE_FILE || typeof name !== "string" || typeof color !== "string" || !Array.isArray(parts)) return null;
    if (!/^#[0-9a-f]{6}$/i.test(color) || !NATIVE_ADDRESSES.includes(address as NativeAddress) || !Object.hasOwn(NATIVE_CYCLE_NAMES, String(cycle))) return null;

    return {
      address: address as NativeAddress,
      color: color.toLowerCase(),
      cycle: cycle as NativeCycle,
      name: name.trim().slice(0, NATIVE_NAME_MAX),
      parts: NATIVE_PARTS.filter((part) => parts.includes(part)),
    };
  } catch {
    return null;
  }
}

/**
 * Whether what a package needs before going live works: the address always, the mail domain
 * only when the package has one, because a step it does not need is not in its list. The
 * server refuses the same (Go: `nativebranding.goLive`).
 */
export const nativeCanGoLive = (steps: readonly { done: boolean; key: string }[]) =>
  steps.every((step) => step.done || (step.key !== "address" && step.key !== "mail"));

/** `planId` on Native Branding's bills: they buy no plan. */
export const NATIVE_PLAN_ID = "native-branding";
/** Days before the end that the next bill is raised. */
export const NATIVE_RAISE_AHEAD_DAYS = 7;

/** Native Branding's bills. They sit beside the plan's and never block, renew or lapse it. */
export const NATIVE_BILL_KINDS = ["NATIVE_SETUP", "NATIVE"] as const;
/** Every bill that is not about the hostel's plan. An add-on's is: it is paid with the plan. */
export const NOT_PLAN_BILL_KINDS = ["SETUP_FEE", ...NATIVE_BILL_KINDS] as const;

export function isNativeBill(kind: string | null | undefined) {
  return kind === "NATIVE_SETUP" || kind === "NATIVE";
}

export type NativeStage = "LIVE" | "PREVIEW" | "SETUP";
export type NativeState = "ENDED" | "GRACE" | "LIVE" | "OFF" | "PREVIEW" | "SETUP";

export type NativeTerm = {
  /** The last instant of the period paid for; null before the go-live day. */
  end: Date | null;
  /** Our manual switch: off since then, whatever the dates say. */
  offAt: Date | null;
  stage: NativeStage;
};

export type NativeStatus = {
  /** The first instant it is ended; null while nothing has a date yet. */
  endedAt: Date | null;
  /** The last instant of grace; null before the go-live day. */
  graceUntil: Date | null;
  /** The first instant it is (or will be) off; null while nothing has a date yet. */
  offSince: Date | null;
  state: NativeState;
};

const after = (instant: Date) => new Date(instant.getTime() + 1);

export function nativeStatus(term: NativeTerm, now: Date): NativeStatus {
  const live = term.stage === "LIVE";
  const graceUntil = live && term.end ? hostelDayEnd(term.end, NATIVE_GRACE_DAYS) : null;
  const lapses = graceUntil && after(graceUntil);
  const offSince = term.offAt && (!lapses || term.offAt < lapses) ? term.offAt : lapses;

  if (!offSince || !(live ? term.end : term.offAt)) {
    // Live with no end is a broken row: show nothing rather than show it for ever.
    return { endedAt: null, graceUntil, offSince, state: live ? "SETUP" : term.stage };
  }

  const endedAt = after(hostelDayEnd(offSince, NATIVE_ENDED_AFTER_DAYS - 1));
  const state = now >= endedAt ? "ENDED" : now >= offSince ? "OFF" : live && now > term.end! ? "GRACE" : term.stage;

  return { endedAt, graceUntil, offSince, state };
}

/** Whether people see the client's name, logo and colour. Preview is for its testers only. */
export function nativeShows(state: NativeState) {
  return state === "LIVE" || state === "GRACE";
}

/**
 * The period a payment buys. Paid early or in grace, it follows the old one, so no day is
 * lost and grace is never free; paid after that, or for the first time, it starts that day.
 */
export function nativeNextPeriod(end: Date | null, paidAt: Date, months: number) {
  const start = end && paidAt <= hostelDayEnd(end, NATIVE_GRACE_DAYS) ? after(end) : paidAt;

  return { end: bsMonthsEnd(start, months), start };
}

/**
 * Which notice a day calls for: 7, 3 and 1 days before the end, then every day of grace
 * (negative). A day the job missed is caught up on its next run. Null: no notice.
 */
export function nativeNotice(daysToEnd: number) {
  if (daysToEnd > NATIVE_RAISE_AHEAD_DAYS || daysToEnd < -NATIVE_GRACE_DAYS) return null;
  if (daysToEnd > 3) return 7;
  if (daysToEnd > 1) return 3;

  return daysToEnd >= 0 ? 1 : daysToEnd;
}
