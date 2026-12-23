import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { type ClientBrand, UNNAMED_BRAND } from "@hostel/shared/brand/client-brand";
import { clientOrigin, isOurHost, OUR_HOST_PATTERN } from "@hostel/shared/brand/our-hosts";

/*
 * A client's own address (docs/NATIVE_BRANDING.md §6), as the pages see it. `proxy.ts` asks
 * the API whose address it is and leaves the answer in a cookie, so a page kept for everyone
 * can wear the client's name before its first paint. On our own addresses there is none.
 */
export { type ClientBrand, UNNAMED_BRAND };

export const CLIENT_BRAND_COOKIE = "client_brand";

/** Sent by the standby's switch, whose own requests arrive under another name. Go: `nativebrand.HostHeader`. */
export const BRAND_HOST_HEADER = "x-brand-host";

/** The client address a request was made on, or null on ours. */
export function clientHost(headers: Pick<Headers, "get">) {
  const host = (headers.get(BRAND_HOST_HEADER) || headers.get("host") || "").toLowerCase().replace(/:\d+$/, "");

  return isOurHost(host) ? null : host;
}

let read: { brand: ClientBrand; raw: string } | null = null;

/** In the browser: the client whose address this page is on, or null on ours. Same object until it changes. */
export function browserClientBrand(): ClientBrand | null {
  if (!clientOrigin()) return null;

  const raw = document.cookie.split("; ").find((part) => part.startsWith(`${CLIENT_BRAND_COOKIE}=`))?.slice(CLIENT_BRAND_COOKIE.length + 1) ?? "";
  if (read?.raw !== raw) {
    let brand = UNNAMED_BRAND;
    try {
      if (raw) brand = { ...UNNAMED_BRAND, ...(JSON.parse(decodeURIComponent(raw)) as Partial<ClientBrand>) };
    } catch {
      // A cookie somebody edited: nobody's name.
    }
    read = { brand, raw };
  }

  return read.brand;
}

/**
 * Their colour on everything and their name in the tab, before the first paint. In every page's
 * head (`app/layout.tsx`): a page is one page for everyone, and only the browser knows the address.
 */
export const CLIENT_BOOT = `if(!/^${OUR_HOST_PATTERN}$/i.test(location.hostname))try{var d=document.documentElement,m=document.cookie.match(/(?:^|; )${CLIENT_BRAND_COOKIE}=([^;]*)/),b=m?JSON.parse(decodeURIComponent(m[1])):{},n=b.name||"${UNNAMED_BRAND.name}";d.dataset.client="";if(b.shades){for(var k in b.shades)d.style.setProperty(k,b.shades[k]);d.dataset.hostelTheme=b.color}var f=function(){var a=document.title,c=a.replace(/^${PLATFORM_NAME}.*/,n).split("${PLATFORM_NAME}").join(n);if(a!==c)document.title=c};f();new MutationObserver(f).observe(document.head,{childList:true,characterData:true,subtree:true})}catch(e){}`;
