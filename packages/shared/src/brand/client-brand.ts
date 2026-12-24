/**
 * What a client's own site and app may know of their Native Brand (docs/NATIVE_BRANDING.md):
 * the server's `GET /public/brand`. No imports: both bundlers read it.
 */
export type ClientBrand = {
  androidUrl: string | null;
  color: string | null;
  /** Their own address. */
  host?: string | null;
  iconUrl: string | null;
  iosUrl: string | null;
  logoUrl: string | null;
  name: string;
  shortName: string;
  supportEmail: string | null;
  supportPhone: string | null;
  /** False: their package has no phone web app, so nothing offers one. */
  webApp?: boolean;
};

/**
 * `GET /public/brand`: null brand = in Preview, and this reader is not one of its testers.
 * `androidApp` is the app that opens this address's links, for Android to check (`/.well-known/assetlinks.json`).
 */
export type BrandAnswer = {
  androidApp?: { certificates: string[]; package: string };
  brand: ClientBrand | null;
  /** Where the app finds them, while that address works, also when `brand` is null. */
  host?: string | null;
  state: "ENDED" | "LIVE" | "OFF" | "PREVIEW";
};

/** A brand we may not show yet (Preview, to a stranger): nobody's name, not ours. */
export const UNNAMED_BRAND: ClientBrand = {
  androidUrl: null,
  color: null,
  iconUrl: null,
  iosUrl: null,
  logoUrl: null,
  name: "Hostel portal",
  shortName: "Hostel portal",
  supportEmail: null,
  supportPhone: null,
};
