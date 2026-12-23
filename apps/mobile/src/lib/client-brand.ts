import { type BrandAnswer, type ClientBrand, UNNAMED_BRAND } from "@hostel/brand/client-brand";

/**
 * Whose app this is (docs/NATIVE_BRANDING.md): a client's, or null, HostelPalika's own.
 *
 * Read once, as the app starts, so a brand that changed or was switched off shows at the next
 * open. In the browser the site writes it into the page on a client's address
 * (`apps/web/src/app/client/app-shell`). A client's phone app is built knowing its address and
 * its name, and after that keeps the server's last answer.
 */
const HOST = process.env.EXPO_PUBLIC_CLIENT_HOST;
const KEY = "client_brand";

/** Loaded only in a client's app: ours never reads the keystore for this. */
const store = () => require("expo-secure-store") as typeof import("expo-secure-store");

function atStart(): ClientBrand | null {
  // `document`: React Native has a `window` and no page.
  if (typeof document !== "undefined") return (globalThis as { clientBrand?: ClientBrand }).clientBrand ?? null;
  if (!HOST) return null;

  let last: BrandAnswer | null = null;
  try {
    last = JSON.parse(store().getItem(KEY) ?? "null") as BrandAnswer | null;
  } catch {
    // Nothing kept yet, or a keystore that refuses: the name it was built with.
  }
  if (last?.state === "OFF" || last?.state === "ENDED") return null;

  const name = process.env.EXPO_PUBLIC_CLIENT_NAME ?? UNNAMED_BRAND.name;

  return last?.brand ?? { ...UNNAMED_BRAND, name, shortName: name };
}

export const CLIENT = atStart();

/** The client a phone app was built for, whether or not its brand is on. Null in ours and in a browser. */
export const BUILT_FOR = HOST ?? null;

/** Keeps the server's answer for the next open. */
export function keepBrandAnswer(answer: BrandAnswer) {
  store().setItem(KEY, JSON.stringify(answer));
}

/** Their logo, their icon, or the letter the site draws for a client with neither. */
export const CLIENT_LOGO = CLIENT
  ? { uri: CLIENT.logoUrl ?? CLIENT.iconUrl ?? `${HOST ? `https://${HOST}` : ""}/pwa-icon-192.png` }
  : null;

/**
 * HostelPalika's own surfaces: the hostel directory and its map, bookings made there, the
 * community, the supply store, referrals, joining the platform, and the guide written about it.
 * A client's app has none.
 */
const OURS_ONLY =
  /^\/(?:\((?:browse|platform|provider|store)\)|search|compare|map|directions|hostels?|saved|book|bookings?|inquiry|community|community-reports|store|cart|categories|orders|card|job|pricing|about|contact|register|register-hostel|service-providers|referrals|ref|guide|manage\/(?:referrals|invite-hostels|backlink|community-settings|platform|system)|legal\/how-booking-works|ui-preview)(?:[/?]|$)/;

/** Is this screen part of the app that is open? Everything is, in ours. */
export function isHere(href: string) {
  return !CLIENT || !OURS_ONLY.test(href);
}
