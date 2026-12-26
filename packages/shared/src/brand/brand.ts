/**
 * The platform's name, once, for the web, the server, the emails and the app.
 *
 * No imports, so Metro can alias this file into the mobile bundle the same way
 * it does `calendar/`, `plans/`, `food/` and `night/`. The app's store identity —
 * the `hostelpalika://` scheme and `com.softmato.hostelpalika` — lives in
 * `apps/mobile/app.json`, not here. Internal identifiers that still contain the
 * old name — cookie and storage keys, the `x-hostelhub-client` header, native
 * module names — are not the brand: renaming them logs people out.
 */
export const PLATFORM_NAME = "HostelPalika";

/** The two-tone wordmark: head in ink, tail in brand green. */
export const PLATFORM_NAME_PARTS = { head: "Hostel", tail: "Palika" } as const;

export const PLATFORM_VENDOR = "Softmato";

/**
 * Where the product actually lives.
 *
 * Anything that leaves this machine and is read somewhere else — an email, a
 * push payload, a printed document — has to point here. A dev server's own
 * address is correct only for the browser that is already on it.
 */
export const PLATFORM_SITE_URL = "https://hostelpalika.com";

/**
 * Where a hostel that is not with us yet writes. Help for people who are is
 * `identity.supportEmail` (Website Config), never this.
 */
export const SALES_EMAIL = "sales@hostelpalika.com";

/** The Android app's Play listing — the package id is fixed by the store. */
export const PLATFORM_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.softmato.hostelpalika";

/** The parent company's own site — the product links back to it, and search engines are told so. */
export const PLATFORM_VENDOR_URL = "https://softmato.com";

export const POWERED_BY = `Powered by ${PLATFORM_VENDOR}`;
