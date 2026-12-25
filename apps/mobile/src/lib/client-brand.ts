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

// `document`: React Native has a `window` and no page.
const IN_BROWSER = typeof document !== "undefined";
/** The name a client's phone app was built with. */
export const BUILT_NAME = process.env.EXPO_PUBLIC_CLIENT_NAME ?? UNNAMED_BRAND.name;

/** What the server last told a client's phone app. */
function kept(): BrandAnswer | null {
  try {
    return JSON.parse(store().getItem(KEY) ?? "null") as BrandAnswer | null;
  } catch {
    // Nothing kept yet, or a keystore that refuses: the name it was built with.
    return null;
  }
}

/** Whose name a client's phone app wears on that word. `over` is why it wears ours; `movedTo` is `MOVED_TO`. */
export function wear(last: BrandAnswer | null) {
  const over = last?.state === "OFF" || last?.state === "ENDED" ? last.state : null;
  const host = last?.host ?? last?.brand?.host;

  return { ...(host && host !== HOST ? { movedTo: host } : {}), client: over ? null : (last?.brand ?? { ...UNNAMED_BRAND, name: BUILT_NAME, shortName: BUILT_NAME }), over };
}

const worn = HOST && !IN_BROWSER ? wear(kept()) : null;

/**
 * A client's phone app after its branding: `OFF`, it is HostelPalika under another icon and offers
 * our app; `ENDED`, all it does is say where to go (docs/NATIVE_BRANDING.md §4). Else null.
 */
export const OVER = worn?.over ?? null;

export const CLIENT: ClientBrand | null = IN_BROWSER
  ? ((globalThis as { clientBrand?: ClientBrand }).clientBrand ?? null)
  : (worn?.client ?? null);

/** The client a phone app was built for, whether or not its brand is on. Null in ours and in a browser. */
export const BUILT_FOR = HOST ?? null;

/** The client's address when it was changed after this phone app was built: its server and its pages are there now. */
export const MOVED_TO = worn?.movedTo ?? null;

/** Keeps the server's answer for the next open. */
export function keepBrandAnswer(answer: BrandAnswer) {
  store().setItem(KEY, JSON.stringify(answer));
}

/** Their logo, their icon, or the letter the site draws for a client with neither. */
export const CLIENT_LOGO = CLIENT
  ? { uri: CLIENT.logoUrl ?? CLIENT.iconUrl ?? `${HOST ? `https://${MOVED_TO ?? HOST}` : ""}/pwa-icon-192.png` }
  : null;

/**
 * HostelPalika's own surfaces: the hostel directory and its map, bookings made there, the
 * community, the supply store, referrals, joining the platform, and what is written about it: the guide, the booking rules
 * and the Offer Program's.
 * A client's app has none. A new screen has to be put on one side or the other: `client-brand.test.ts`.
 */
const OURS_ONLY =
  /^\/(?:\((?:browse|platform|provider|store|team)\)|search|compare|map|directions|hostels?|saved|book|bookings?|inquiry|community|community-reports|store|cart|categories|orders|card|job|team|creators?|pricing|about|contact|register|register-hostel|native-branding|service-providers|referrals|ref|guide|manage\/(?:referrals|invite-hostels|backlink|community-settings|platform|system)|legal\/(?:how-booking-works|refund-policy)|offer-program\/rules|ui-preview)(?:[/?]|$)/;

/** Is this screen part of the app that is open? Everything is, in ours. */
export function isHere(href: string) {
  return !CLIENT || !OURS_ONLY.test(href);
}
