/**
 * When a Native Brand shows (docs/NATIVE_BRANDING.md §4). Worked out from the dates each
 * time it is asked for, so no job has to run on time. Go's copy is
 * `internal/platform/nativebrand/state.go`; both pass `testdata/vectors/native-brand.json`.
 */
import { PLATFORM_NAME, PLATFORM_SITE_URL } from "../brand/brand";
import { bsMonthsEnd, hostelDayEnd } from "../calendar/bs";

/** Days after the end that the brand still shows. They count inside the next period. */
export const NATIVE_GRACE_DAYS = 3;
/** Days the owner has to try it before the rest of the setup is due. Go: `nativebrand.TestDays`. */
export const NATIVE_TEST_DAYS = 3;
/** Days to pay for the first period, counted inside it from the go-live day. Go: `nativebrand.PayDays`. */
export const NATIVE_PAY_DAYS = 7;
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
  webApp: "iPhone app",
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

/**
 * The list: every part together, and how much of that each part is. The web portal is the rest.
 * `ours` is not in that sum: what a name under hostelpalika.com adds (owner, 2026-12-25).
 */
export type NativeList = NativePrice & { ours: NativePrice; parts: Record<NativePart, NativePrice> };

export const DEFAULT_NATIVE_PRICE: NativeList = {
  annual: 100_000,
  halfYearly: 55_000,
  monthly: 10_000,
  ours: { annual: 999, halfYearly: 549, monthly: 99, setup: 0 },
  parts: {
    android: { annual: 35_000, halfYearly: 19_250, monthly: 3_500, setup: 15_000 },
    mail: { annual: 10_000, halfYearly: 5_500, monthly: 1_000, setup: 5_000 },
    webApp: { annual: 15_000, halfYearly: 8_250, monthly: 1_500, setup: 5_000 },
  },
  setup: 35_000,
};

/** What there was before packages. A part added to `NATIVE_PARTS` later is not theirs until they buy it. Go: `plans.NativeFirst`. */
const NATIVE_FIRST: readonly string[] = ["webApp", "android", "mail"];

export const hasNativePart = (parts: readonly string[] | null | undefined, part: NativePart) => (parts ?? NATIVE_FIRST).includes(part);

/** The parts of a package in the order they are shown. */
export const nativePartsOf = (parts: readonly string[] | null | undefined) => NATIVE_PARTS.filter((part) => hasNativePart(parts, part));

/** What a package costs: everything, less the parts left out, and a name of ours if it has one. Go: `plans.NativeList.Package`. */
export function nativePackagePrice(list: NativeList, parts: readonly string[] | null | undefined, address: NativeAddress = "own"): NativePrice {
  const without = NATIVE_PARTS.filter((part) => !hasNativePart(parts, part));
  const of = (key: keyof NativePrice) => Math.max(0, without.reduce((sum, part) => sum - list.parts[part][key], list[key])) + (address === "ours" ? list.ours[key] : 0);

  return { annual: of("annual"), halfYearly: of("halfYearly"), monthly: of("monthly"), setup: of("setup") };
}

export const nativePackageNames = (parts: readonly string[] | null | undefined) =>
  [NATIVE_PORTAL_NAME, ...nativePartsOf(parts).map((part) => NATIVE_PART_NAMES[part])];

/** A package in a few words, for a list. */
export function nativePackageLabel(parts: readonly string[] | null | undefined) {
  return nativePartsOf(parts).length === NATIVE_PARTS.length ? "Everything" : nativePackageNames(parts).join(", ");
}

/**
 * Where the portal lives: on the hostel's own domain, or on a name of ours (himal.hostelpalika.com),
 * which needs no DNS record of theirs and no certificate, and costs a little more (`ours`).
 */
export const NATIVE_ADDRESSES = ["own", "ours"] as const;
export type NativeAddress = (typeof NATIVE_ADDRESSES)[number];
/** As platform staff read it. Go: `nativebranding.addressWords`. */
export const NATIVE_ADDRESS_NAMES: Record<NativeAddress, string> = { ours: "a name under hostelpalika.com", own: "their own domain" };
/** Whether a client's address is a name of ours. */
export const isOurNativeAddress = (host: string) => host.endsWith(`.${new URL(PLATFORM_SITE_URL).hostname}`);

/** The package as platform staff read it under a lead. Go: `plans.NativeList.Lead`. */
export function nativeLeadPackage(list: NativeList, parts: readonly string[], cycle: NativeCycle, address: NativeAddress) {
  const price = nativePackagePrice(list, parts, address);
  const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;

  return `Package: ${nativePackageNames(parts).join(", ")}\nPrice: setup ${rupees(price.setup)}, then ${rupees(price[cycle])} for ${NATIVE_CYCLE_NAMES[cycle]}`;
}

export const NATIVE_CYCLE_NAMES = { annual: "1 year", halfYearly: "6 months", monthly: "1 month" } as const;
export type NativeCycle = keyof typeof NATIVE_CYCLE_NAMES;

/** The longest name a client's app and mail can have. */
export const NATIVE_NAME_MAX = 40;

/** What a hostel put together: on the public page, or in its portal, from where it is sent to us. */
export type NativePackage = {
  address: NativeAddress;
  /** The end of their Android app's id, after `NATIVE_APP_PREFIX`. */
  appId?: string;
  color: string;
  cycle: NativeCycle;
  /** The web address they would like. */
  host?: string;
  name: string;
  parts: NativePart[];
};
/** Every client's app id starts like this: Google Play has one for each app, for good. */
export const NATIVE_APP_PREFIX = "com.softmato.";
/** Go: `slugRe` and `hostRe`. */
const NATIVE_APP_ID = /^[a-z][a-z0-9]{2,30}$/;
const NATIVE_HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,24}$/;
export const isNativeHost = (host: string) => host.length <= 253 && NATIVE_HOST.test(host);
/** The logo and the app's icon uploaded for a package. */
export type NativePictures = { iconAssetId?: string; iconUrl?: string; logoAssetId?: string; logoUrl?: string };
/** One of them while a package is being built: its id with us, and where it is. */
export type NativePicture = { id: string; url: string };
export type NativeFile = NativePackage & { icon?: NativePicture; logo?: NativePicture };
/** How long we keep one for a package that is not sent. Go: `nativebranding.pictureWaits`. */
export const NATIVE_PICTURE_DAYS = 30;
/** Said where a client chooses its look, on the website and in the app. */
export const NATIVE_FINAL_LOOK = "Make sure this is your final name, logo, icon and colour. Once your Android app is built with them, a change means building it again, and that costs a fee.";
/** The one that waits with us. Go: `nativebranding/request.go`. */
export type NativeRequest = NativePackage & NativePictures & { message: string; sentAt: string };

/** One of them as superadmin sees it, with who to call. `id` is its row in the Feedback inbox. */
export type NativeAsked = {
  contact: { name: string; phone: string };
  hostel: { id: string; name: string };
  id: string;
  package: Omit<NativeRequest, "sentAt">;
  sentAt: string;
  /** Nobody has dealt with it yet. */
  waiting?: boolean;
};

/**
 * Our price for a change a client asked for: another package, name, logo or colour. Nothing
 * changes until the owner says yes; a live client's look changes once it is paid. Go: `change.go`.
 */
export type NativeChange = { agreed: boolean; at: string; once: number; package: Omit<NativeRequest, "sentAt">; price: NativePrice };

type Changeable = { host: string | null; look: { color: string; iconUrl?: string | null; logoUrl?: string | null; name: string }; parts: readonly string[] };

/** What is different in a package a client asked for, one short line each. */
export function nativeChanges({ host, look, parts }: Changeable, to: Omit<NativeRequest, "sentAt">): string[] {
  const out = NATIVE_PARTS.filter((part) => hasNativePart(parts, part) !== to.parts.includes(part)).map((part) => `${to.parts.includes(part) ? "Add" : "Take out"}: ${NATIVE_PART_NAMES[part]}`);

  if (to.name !== look.name) out.push(`Name: ${to.name}`);
  if (to.color !== look.color) out.push("A new colour");
  if (to.logoUrl && to.logoUrl !== look.logoUrl) out.push("A new logo");
  if (to.iconUrl && to.iconUrl !== look.iconUrl) out.push("A new app icon");
  if (to.host && to.host !== host) out.push(`Address: ${to.host}`);

  return out;
}

/** Said where a client asks for a change, on the website and in the app. */
export const NATIVE_CHANGE_NOTE = "A change costs a fee, because we build it again. We tell you the price first. Nothing changes until you say yes.";

/** The first word of a hostel's name, as an app id can hold it: where a client's short name starts from. */
export const nativeShortName = (name: string) => (name.toLowerCase().match(/[a-z][a-z0-9]*/)?.[0] ?? "").slice(0, 31);

const PACKAGE_FILE = "hostelpalika-native-package";

/** A package as a file, for somebody whose hostel is not here yet. No price in it: that is ours to say, on the day it is sent. */
/** Only what a file may have: whoever has it cannot delete the pictures in it. */
export function nativePackageFile({ address, appId, color, cycle, host, icon, logo, name, parts }: NativeFile) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "hostel";

  return { name: `${slug}-native-branding.json`, text: JSON.stringify({ kind: PACKAGE_FILE, name, color, address, host, parts, appId, cycle, logo: filePicture(logo), icon: filePicture(icon) }, null, 2) };
}

/** Where Go keeps them (`nativebranding.picturePrefix`), and on a developer's own machine. */
const PICTURE_URL = /^(?:https:\/\/[\w.-]+|http:\/\/(?:localhost|127\.0\.0\.1):\d+)\/(?:[\w-]+\/)*native-pictures\/[0-9a-f-]{36}\.(?:jpeg|png|webp)$/;
function filePicture(value: unknown): NativePicture | undefined {
  const { id, url } = (value ?? {}) as Record<string, unknown>;
  return typeof id === "string" && /^[0-9a-f]{24}$/.test(id) && typeof url === "string" && url.length < 300 && PICTURE_URL.test(url) ? { id, url } : undefined;
}

/** What such a file says, or null when it is not one. Anybody can have edited it, so nothing else in it is used. */
export function readNativePackageFile(text: string): NativeFile | null {
  try {
    const { address, appId, color, cycle, host, icon, kind, logo, name, parts } = JSON.parse(text) as Record<string, unknown>;
    if (kind !== PACKAGE_FILE || typeof name !== "string" || typeof color !== "string" || !Array.isArray(parts)) return null;
    if (!/^#[0-9a-f]{6}$/i.test(color) || !NATIVE_ADDRESSES.includes(address as NativeAddress) || !Object.hasOwn(NATIVE_CYCLE_NAMES, String(cycle))) return null;

    return {
      address: address as NativeAddress,
      appId: typeof appId === "string" && NATIVE_APP_ID.test(appId) ? appId : undefined,
      color: color.toLowerCase(),
      cycle: cycle as NativeCycle,
      host: typeof host === "string" && isNativeHost(host) && isOurNativeAddress(host) === (address === "ours") ? host : undefined,
      icon: filePicture(icon),
      logo: filePicture(logo),
      name: name.trim().slice(0, NATIVE_NAME_MAX),
      parts: NATIVE_PARTS.filter((part) => parts.includes(part)),
    };
  } catch {
    return null;
  }
}

/** Something one side wrote to the other. */
export type NativeSaid = { at: string; text: string };
export type NativePaid = { amount: number; cycle: string; invoiceNumber: string; kind: "NATIVE" | "NATIVE_SETUP"; paidAt: string | null; receiptNumber: string };
/** Where a client is on its way to live. The owner and platform staff see the same. Go: `flow`. */
export type NativeFlow = {
  /** The owner tried it, and it is right. */
  approved: boolean;
  /** What they asked for since, with our price. */
  change: NativeChange | null;
  /** The last day for the first period, while it is not paid. */
  payBy: string | null;
  /** That came in, newest first. */
  payments: NativePaid[];
  /** What the owner found while testing, until it is ready again. */
  problem: NativeSaid | null;
  setupFee: number;
  /** Of the setup, what is paid before the work starts. Half, if nothing else was agreed. */
  setupFirst: number;
  setupPaid: number;
  testEnds: string | null;
  /** The days to test are over: paused until the rest of the setup is paid. */
  testOver: boolean;
  /** What we told the owner about the work, newest first. */
  updates: NativeSaid[];
};

/** Half of the setup is paid before the work starts, unless we agreed something else. Go: `plans.NativePrice.First`. */
export const nativeHalf = (setup: number) => Math.ceil(setup / 2);

/** A part of our work, as the owner reads it. Go: `ourWork` in `nativebranding/owner.go`. */
export type NativeWork = { done: boolean; key: string };
export const NATIVE_WORK_NAMES: Record<string, string> = {
  address: "Your web address",
  app: "Your Android app, to try",
  look: "Your name, logo and colour",
  mail: "Mail from your own domain",
  store: "Your app on Google Play",
};

export type NativeProgressKey = "live" | "period" | "rest" | "sent" | "start" | "test" | "work";
export type NativeProgressStep = { key: NativeProgressKey; state: "done" | "next" | "now"; text: string; title: string };

/**
 * The way to live as the owner reads it, in short words. `inApp` leaves the paying out: Google
 * Play wants its own billing for that, so the app only says how the work stands.
 */
export function nativeProgress(brand: Partial<NativeFlow> & { agreement: unknown; parts?: readonly string[] | null; /** Sent, and not accepted yet. */ sent?: boolean; state: NativeState }, inApp = false): NativeProgressStep[] {
  const { approved, payBy, problem, setupFee = 0, setupPaid = 0, state, testOver } = brand;
  const first = brand.setupFirst ?? nativeHalf(setupFee);
  const rupees = `NPR ${first.toLocaleString("en-IN")}`;
  const open = state === "OPEN";
  const live = !nativeSettingUp(state);
  const rest = setupPaid < setupFee;
  const android = hasNativePart(brand.parts, "android");
  const now: NativeProgressKey | null = brand.sent
    ? "sent"
    : live
    ? payBy ? "period" : null
    : open
    ? "live"
    : state === "PREVIEW"
      ? approved || testOver ? (rest ? "rest" : "live") : "test"
      : brand.agreement && (first === 0 || setupPaid > 0) ? "work" : "start";
  const all: Omit<NativeProgressStep, "state">[] = [
    { key: "sent", text: "Our team contacts you soon. When we accept it, you get a mail.", title: "We look at your package" },
    inApp
      ? { key: "start", text: "Sign it on the website, in Settings.", title: "Agreement" }
      : { key: "start", text: "Our work starts that day.", title: first ? `Sign, and pay ${rupees}${first < setupFee ? " of the setup" : ", the setup"}` : "Sign the agreement" },
    { key: "work", text: "First your website, then your app. You see here what is ready.", title: "We build it" },
    {
      key: "test",
      text: problem ? `We are fixing what you told us. Then you get ${NATIVE_TEST_DAYS} new days.` : "Only your testers see it. Approve it, or tell us what is wrong. We fix that free of charge.",
      title: `You try it for ${NATIVE_TEST_DAYS} days`,
    },
    {
      key: "rest",
      text: inApp ? "We finish the last steps." : testOver && !approved ? "Your days to test are over. It is paused until this is paid." : "After you approved it. Until it is paid, everything waits.",
      title: inApp ? "Setup finished" : first ? "Pay the rest of the setup" : "Pay the setup",
    },
    {
      key: "live",
      text: open
        ? `Everybody in your hostel can use your portal already${inApp ? "" : ", free of charge"}. ${android ? "It goes live when your app is on Google Play." : "We put it live soon."}`
        : `${android ? "When your app is on Google Play. Google checks it first, and until then your people go on as now." : "Everybody in your hostel sees your own name."}${inApp ? "" : ` Your first period starts on this day, not before.`}`,
      title: "We put it live",
    },
    {
      key: "period",
      text: `You have ${NATIVE_PAY_DAYS} days from the day it goes live. They are part of the period, so paying early costs you nothing. Not paid in time, ${PLATFORM_NAME}'s name comes back and nothing is lost.`,
      title: "Pay for your first period",
    },
  ];
  const steps = all.filter(({ key }) => (key !== "rest" || setupFee > first || now === "rest") && (key !== "period" || !inApp));
  const at = now ? steps.findIndex(({ key }) => key === now) : -1;

  return steps.map((step, index) => ({ ...step, state: at < 0 || index < at ? "done" : index === at ? "now" : "next" }));
}

/** One payment of a client: how much, and when we ask for it. */
export type NativeDue = { amount: number; key: "first" | "period" | "rest"; state: "later" | "now" | "paid"; title: string; when: string };

/**
 * What a client pays, and when, for both sides (owner, 2026-12-26). The setup in two parts, and
 * the period only from the day we put it live. A part of nothing is left out.
 */
export function nativeDues({ approved, cycle, payBy, price, setupFirst, setupPaid = 0, state = "SETUP", testOver }: Partial<Pick<NativeFlow, "approved" | "payBy" | "setupFirst" | "setupPaid" | "testOver">> & { cycle: NativeCycle; price: NativePrice; /** None: only what will be. */ state?: NativeState }, sent = false): NativeDue[] {
  const first = Math.min(setupFirst ?? nativeHalf(price.setup), price.setup);
  const started = !nativeSettingUp(state);
  const dues: NativeDue[] = [
    { amount: first, key: "first", state: setupPaid >= first ? "paid" : sent ? "later" : "now", title: first === price.setup ? "Setup" : "First part of the setup", when: "After signing, before the work starts" },
    { amount: price.setup - first, key: "rest", state: setupPaid >= price.setup ? "paid" : approved || testOver ? "now" : "later", title: first ? "Rest of the setup" : "Setup", when: "After testing and approval" },
    { amount: price[cycle], key: "period", state: started ? (payBy ? "now" : "paid") : "later", title: `Every ${NATIVE_CYCLE_NAMES[cycle].replace(/^1 /, "")}`, when: `From the day everything is live. The first one within ${NATIVE_PAY_DAYS} days` },
  ];

  return dues.filter((due) => due.amount > 0);
}

/**
 * Whether what a package needs before going live works: the address always, the mail domain and
 * the app on Google Play only when the package has them, because a step it does not need is not in
 * its list. For everybody free of charge, the app may still be missing. The server refuses the
 * same (Go: `goLive`, `openToAll`, `billing.NativeGoLive`).
 */
export const nativeCanGoLive = (steps: readonly { done: boolean; key: string }[], free = false) => !nativeWaitsFor(steps, free).length;
const NATIVE_NEEDS: Record<string, string> = { address: "their address", mail: "their mail domain", store: "their app on Google Play" };
/** What of that is missing, in words for platform staff. */
export const nativeWaitsFor = (steps: readonly { done: boolean; key: string }[], free = false) => steps.filter(({ done, key }) => !done && NATIVE_NEEDS[key] && !(free && key === "store")).map(({ key }) => NATIVE_NEEDS[key]);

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
/** `OPEN`: everybody has it, free, before the day it goes live. */
export type NativeState = "ENDED" | "GRACE" | "LIVE" | "OFF" | "OPEN" | "PREVIEW" | "SETUP";
/** Before the day it goes live: no period runs, and nothing but the setup is paid. */
export const nativeSettingUp = (state: NativeState) => state === "SETUP" || state === "PREVIEW" || state === "OPEN";

export type NativeTerm = {
  /** The last instant of the period paid for; null before the go-live day. */
  end: Date | null;
  /** Our manual switch: off since then, whatever the dates say. */
  offAt: Date | null;
  /** We let everybody in before the go-live day. */
  open?: boolean;
  /** The last instant to pay for the first period; null once it is paid. */
  payBy?: Date | null;
  stage: NativeStage;
};

export type NativeStatus = {
  /** The first instant it is ended; null while nothing has a date yet. */
  endedAt: Date | null;
  /** The last instant it shows without another payment; null before the go-live day. */
  graceUntil: Date | null;
  /** The first instant it is (or will be) off; null while nothing has a date yet. */
  offSince: Date | null;
  state: NativeState;
};

const after = (instant: Date) => new Date(instant.getTime() + 1);

export function nativeStatus(term: NativeTerm, now: Date): NativeStatus {
  const live = term.stage === "LIVE";
  const stage = term.stage === "PREVIEW" && term.open ? "OPEN" : term.stage;
  const graceUntil = live && term.end ? (term.payBy ?? hostelDayEnd(term.end, NATIVE_GRACE_DAYS)) : null;
  const lapses = graceUntil && after(graceUntil);
  const offSince = term.offAt && (!lapses || term.offAt < lapses) ? term.offAt : lapses;

  if (!offSince || !(live ? term.end : term.offAt)) {
    // Live with no end is a broken row: show nothing rather than show it for ever.
    return { endedAt: null, graceUntil, offSince, state: live ? "SETUP" : stage };
  }

  const endedAt = after(hostelDayEnd(offSince, NATIVE_ENDED_AFTER_DAYS - 1));
  const state = now >= endedAt ? "ENDED" : now >= offSince ? "OFF" : live && now > term.end! ? "GRACE" : stage;

  return { endedAt, graceUntil, offSince, state };
}

/** Whether people see the client's name, logo and colour. Preview is for its testers only. */
export function nativeShows(state: NativeState) {
  return state === "LIVE" || state === "GRACE" || state === "OPEN";
}

/**
 * The period a payment buys. Paid early or in grace, it follows the old one, so no day is
 * lost and grace is never free; paid after that, or for the first time, it starts that day.
 */
export function nativeNextPeriod(end: Date | null, paidAt: Date, months: number) {
  const start = end && paidAt <= hostelDayEnd(end, NATIVE_GRACE_DAYS) ? after(end) : paidAt;

  return { end: bsMonthsEnd(start, months), start };
}

/** The first period runs since the go-live day, whichever length is paid. Paid too late, it starts that day. Go: `nextNative`. */
export function nativeFirstPeriod(start: Date | null, payBy: Date, paidAt: Date, months: number) {
  const from = start && paidAt <= payBy ? start : paidAt;

  return { end: bsMonthsEnd(from, months), start: from };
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
