import type { NativeAsked, NativeFlow, NativePart, NativePrice, NativeRequest, NativeState, NativeWork } from "@hostel/plans/native-brand";

import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";

/**
 * Native Branding (docs/NATIVE_BRANDING.md): a hostel under its own name, address and app.
 * The owner's half has no price and nothing to pay with: Google's rules keep our own
 * services' payments out of the app, so those stay on the website.
 */
export type NativeLook = {
  color: string;
  iconAssetId: string | null;
  iconUrl: string | null;
  logoAssetId: string | null;
  logoUrl: string | null;
  name: string;
  shortName: string;
  supportEmail: string;
  supportPhone: string;
};

export type DnsRecord = { name: string; ok?: boolean; priority?: number; type: string; value: string };
type Agreement = { refCode: string; signedAt: string; signerName: string } | null;
type Mail = { domain: string; records: DnsRecord[]; status: "" | "ACTIVE" | "BROKEN" | "PENDING" };

/** Somebody who sees the brand before it is live. */
export type NativeTester = { email: string | null; id: string; name: string };

export type OwnNativeBrand = Partial<NativeFlow> & {
  agreement: Agreement;
  app: { storeUrl: string | null; updatedAt: string | null; version: number | null };
  daysLeft: number | null;
  end: string | null;
  graceUntil: string | null;
  host: string | null;
  look: NativeLook;
  mail: Mail;
  offSince: string | null;
  /** Of its package, beside the web portal. */
  parts: NativePart[];
  state: NativeState;
  testers?: NativeTester[];
  /** Our part of the way, and what of it is ready. */
  work?: NativeWork[];
};

/** `brand` null: not set up yet. `request`: the package, or the change, they sent and we look at. */
export type OwnNative = { brand: OwnNativeBrand | null; request?: NativeRequest };

export type AddressCheck = { host: string; problem: string | null; ready: boolean; record: DnsRecord | null };

export const NATIVE_STATES: Record<NativeState, { label: string; tone: "danger" | "info" | "neutral" | "success" | "warning" }> = {
  ENDED: { label: "Ended", tone: "neutral" },
  GRACE: { label: "Grace", tone: "warning" },
  LIVE: { label: "Live", tone: "success" },
  OFF: { label: "Off", tone: "danger" },
  OPEN: { label: "Open, free", tone: "info" },
  PREVIEW: { label: "Preview", tone: "info" },
  SETUP: { label: "Setting up", tone: "warning" },
};

const get = async <T>(path: string) => unwrap(await api.get<ApiEnvelope<T>>(path));
const send = async <T>(method: "delete" | "patch" | "post", path: string, body?: unknown) =>
  unwrap(await api[method]<ApiEnvelope<T>>(path, body as never));

const OWN = "/hostel-admin/native-branding";

/** Refused to everybody but the hostel's owner. */
export const getOwnNative = () => get<OwnNative>(OWN);
export const OWN_NATIVE_KEY = "admin:native-branding:2";
export const saveOwnLook = async (look: Partial<NativeLook>) => (await send<{ brand: OwnNativeBrand }>("patch", OWN, look)).brand;
/** People of the hostel, by email or phone: one on each line, or with commas between. */
export const addOwnTesters = async (account: string) => (await send<{ brand: OwnNativeBrand }>("post", `${OWN}/testers`, { account })).brand;
export const removeOwnTester = async (userId: string) => (await send<{ brand: OwnNativeBrand }>("delete", `${OWN}/testers/${userId}`)).brand;
export const approveOwnBrand = async () => (await send<{ brand: OwnNativeBrand }>("post", `${OWN}/approve`)).brand;
/** What is wrong with what they tried. Their days to test stop until we have fixed it. */
export const tellOwnProblem = async (message: string) => (await send<{ brand: OwnNativeBrand }>("post", `${OWN}/problem`, { message })).brand;
export const checkOwnAddress = async () => (await send<{ address: AddressCheck }>("post", `${OWN}/address/check`)).address;
export const checkOwnMail = async () => (await send<{ mail: Mail }>("post", `${OWN}/mail/check`)).mail;

/* The superadmin's desk. Go only: `server/internal/modules/nativebranding`. */

export type NativeCycle = "annual" | "halfYearly" | "monthly";
/** A price we typed: once, and for the length they pay. */
export type NativeTyped = { once: number; price: Partial<Record<NativeCycle, number>> };

export type NativeClient = Partial<NativeFlow> & {
  agreement: Agreement;
  android: { package: string | null; storeUrl: string | null };
  bills?: { amountDue: number; cycle: string; inReview: boolean; invoiceNumber: string; kind: "NATIVE" | "NATIVE_SETUP" }[];
  brand: NativeLook;
  cycle: NativeCycle | null;
  end: string | null;
  graceUntil: string | null;
  host: string | null;
  hostel: { id: string; name: string };
  mail: Mail;
  offAt: string | null;
  offReason: string;
  offSince: string | null;
  parts: NativePart[];
  price: Record<NativeCycle | "setup", number>;
  /** What the change that waits for our price costs at our list. */
  quote?: { once: number; price: NativePrice };
  /** What its owner sent us last. */
  request?: NativeAsked;
  release: { at: string | null; behind: number; failed: boolean; needsBuild: boolean; number: number | null } | null;
  slug: string;
  state: NativeState;
  steps?: { done: boolean; hand: boolean; key: string }[];
  testers?: NativeTester[];
};

const DESK = "/platform/native-brands";
const one = async (method: "delete" | "patch" | "post", path: string, body?: unknown) =>
  (await send<{ brand: NativeClient }>(method, `${DESK}/${path}`, body)).brand;

export const listNativeClients = () => get<{ brands: NativeClient[]; requests?: NativeAsked[] }>(DESK);
/** Starts a client with the package its owner asked for, at our price. `setupFirst`: left out, half. */
export const startNativeClient = async (hostelId: string, slug: string, parts: NativePart[], { once, price }: NativeTyped, setupFirst?: number) =>
  (await send<{ brand: NativeClient }>("post", DESK, { hostelId, parts, price: { ...price, setup: once }, slug, ...(setupFirst === undefined ? {} : { setupFirst }) })).brand;
/** Our price for a change they asked for. They say yes or no in their portal. */
export const priceNativeChange = (hostelId: string, typed: NativeTyped) => one("post", `${hostelId}/accept`, typed);
/** Of the setup, what is paid before the work starts. Null: half. */
export const setNativeFirst = (hostelId: string, setupFirst: number | null) => one("patch", hostelId, { setupFirst });
export const getNativeClient = async (hostelId: string) => (await get<{ brand: NativeClient }>(`${DESK}/${hostelId}`)).brand;
export const tickNativeSteps = (hostelId: string, checklist: string[]) => one("patch", hostelId, { checklist });
export const showNativePreview = (hostelId: string, on: boolean) => one("post", `${hostelId}/preview`, { on });
/** To everybody, free, before the day it goes live. */
export const openNativeToAll = (hostelId: string, on: boolean) => one("post", `${hostelId}/preview`, { all: true, on });
/** How the work goes, to the owner: a mail, a notification, and the list in their portal. */
export const sendNativeUpdate = (hostelId: string, message: string) => one("post", `${hostelId}/updates`, { message });
export const nativeGoLive = (hostelId: string, free?: NativeCycle) => one("post", `${hostelId}/go-live`, free ? { free } : {});
export const switchNative = (hostelId: string, on: boolean, reason = "") => one("post", `${hostelId}/switch`, { on, reason });
export const addNativeTester = (hostelId: string, account: string) => one("post", `${hostelId}/testers`, { account });
export const removeNativeTester = (hostelId: string, userId: string) => one("delete", `${hostelId}/testers/${userId}`);
export const raiseNativeBill = (hostelId: string, cycle: NativeCycle | null) =>
  send<unknown>("post", `${DESK}/${hostelId}/bills`, cycle ? { cycle, kind: "period" } : { kind: "setup" });
