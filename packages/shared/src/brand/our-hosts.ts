/**
 * Which web addresses are HostelPalika's own. Any other name the site answers on belongs to
 * a Native Branding client (docs/NATIVE_BRANDING.md §6), whose pages, API calls and cookies
 * all stay on that one address. A client's name may be under hostelpalika.com, as Demo
 * Residency's is, so our own names are listed one by one. No imports: both bundlers read it.
 */
export const OUR_HOST_PATTERN =
  "(?:(?:(?:www|next|api)\\.)?hostelpalika\\.com|hostelpalika\\.softmato\\.com|.*\\.vercel\\.app|[^.]+|\\d+(?:\\.\\d+){3}|.*\\.local|\\[.*)";

const OURS = new RegExp(`^${OUR_HOST_PATTERN}$`, "i");

/** `hostname` alone, or with a port. A name with no dot is a machine beside us (`localhost`, `web`). */
export function isOurHost(hostname: string) {
  const name = hostname.trim().replace(/:\d+$/, "").replace(/\.$/, "");

  return !name || OURS.test(name);
}

/** The same page or file at the address the browser is on: the sign-in there does not reach ours. */
export function hereUrl(url: string) {
  const here = clientOrigin();

  return here ? url.replace(/^https?:\/\/[^/]+/, here) : url;
}

/** In a browser on a client's own address, that address; null on ours, and outside a browser. */
export function clientOrigin(): string | null {
  // `document`: React Native has a `window` and no page.
  if (typeof document === "undefined" || typeof location === "undefined") return null;

  return isOurHost(location.hostname) ? null : location.origin;
}
