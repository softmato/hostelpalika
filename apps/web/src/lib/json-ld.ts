import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import {
  PLATFORM_NAME,
  PLATFORM_PLAY_STORE_URL,
  PLATFORM_VENDOR,
  PLATFORM_VENDOR_URL,
} from "@hostel/shared/brand/brand";

import { siteUrl } from "@/lib/site";

/**
 * schema.org records for the public site, one builder per kind of page.
 *
 * The rule for every builder: state only what the page itself shows. A rating
 * appears only when real reviews exist, a price only when the hostel set one,
 * and nothing is inferred to make a result look richer — structured data that
 * disagrees with the page is how a site loses rich results altogether.
 *
 * Builders return plain objects; `serializeJsonLd` is the only way they reach
 * HTML, because hostel names and descriptions are typed by owners and a
 * `</script>` inside one must not close the tag.
 */

type JsonLd = Record<string, unknown>;

const CONTEXT = "https://schema.org";

export function absoluteUrl(path: string) {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  return `${siteUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}

export function organizationId() {
  return `${siteUrl()}/#organization`;
}

function websiteId() {
  return `${siteUrl()}/#website`;
}

const LINE_SEPARATOR = new RegExp(String.fromCharCode(0x2028), "g");
const PARAGRAPH_SEPARATOR = new RegExp(String.fromCharCode(0x2029), "g");

/** Safe inside `<script type="application/ld+json">`, whatever an owner typed. */
export function serializeJsonLd(data: JsonLd | JsonLd[]) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(LINE_SEPARATOR, "\\u2028")
    .replace(PARAGRAPH_SEPARATOR, "\\u2029");
}

/**
 * Softmato, the company HostelPalika is a product of. Declared on the product's
 * own records so search engines connect the two, and linked from the footer so
 * a person can see it too.
 */
export function vendorJsonLd(legalName?: string): JsonLd {
  return {
    "@type": "Organization",
    legalName: legalName || undefined,
    logo: absoluteUrl("/brand/softmato.png"),
    name: PLATFORM_VENDOR,
    url: PLATFORM_VENDOR_URL,
  };
}

/**
 * What the company is, in one sentence an answer engine can quote. Both sides
 * of the platform, because both are what people search for: students and
 * parents looking for a hostel, and owners looking for software to run one.
 */
export const ORGANIZATION_DESCRIPTION = `${PLATFORM_NAME} is hostel management software made in Nepal for private hostels. Owners, wardens, cooks, residents and parents run rent, food, attendance and records together, and the hostels on it are listed for students and parents to find and compare.`;

export function organizationJsonLd(input: {
  address: string;
  alternateNames: string[];
  email: string;
  phone: string;
  sameAs: string[];
  vendorLegalName?: string;
}): JsonLd {
  const contact = input.email || input.phone;

  return {
    "@context": CONTEXT,
    "@id": organizationId(),
    "@type": "Organization",
    address: input.address
      ? { "@type": "PostalAddress", addressCountry: "NP", addressLocality: input.address }
      : undefined,
    alternateName: input.alternateNames.length ? input.alternateNames : undefined,
    areaServed: { "@type": "Country", name: "Nepal" },
    contactPoint: contact
      ? [
          {
            "@type": "ContactPoint",
            areaServed: "NP",
            contactType: "customer support",
            email: input.email || undefined,
            telephone: input.phone || undefined,
          },
        ]
      : undefined,
    email: input.email || undefined,
    description: ORGANIZATION_DESCRIPTION,
    logo: absoluteUrl("/icon.png"),
    name: PLATFORM_NAME,
    parentOrganization: vendorJsonLd(input.vendorLegalName),
    sameAs: input.sameAs.length ? input.sameAs : undefined,
    url: siteUrl(),
  };
}

/**
 * The other names Google may print beside our results.
 *
 * Google reads `alternateName` on this record as our request for a site name,
 * in order, and a domain in the list is the documented way to ask for the
 * domain itself. "hostelpalika.com" sat here until 2026-12-25 and Google showed
 * it instead of HostelPalika. So a domain, or the name in another case, never
 * leaves this function, whatever Website Config holds.
 */
export function siteNameAlternates(names: string[]) {
  return names.filter(
    (name) =>
      name.toLowerCase() !== PLATFORM_NAME.toLowerCase() && !/\.[a-z]{2,}\/?$/i.test(name.trim()),
  );
}

/** The sitelinks search box searches the hostel listing, the site's real search. */
export function websiteJsonLd(names: string[] = []): JsonLd {
  const alternateNames = siteNameAlternates(names);

  return {
    "@context": CONTEXT,
    "@id": websiteId(),
    "@type": "WebSite",
    alternateName: alternateNames.length ? alternateNames : undefined,
    inLanguage: "en-NP",
    name: PLATFORM_NAME,
    potentialAction: {
      "@type": "SearchAction",
      "query-input": "required name=search_term_string",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteUrl()}/hostels?search={search_term_string}`,
      },
    },
    publisher: { "@id": organizationId() },
    // With the slash, as the canonical home address Google matches it to.
    url: `${siteUrl()}/`,
  };
}

/** The portal and the app together: what search shows for the product, in place of a logo. */
export const PRODUCT_IMAGE = "/mockups/warden-dashboard.webp";

/**
 * The product itself, on the web and on Google Play. Add iOS the day the App
 * Store listing is live, not before.
 */
export function softwareApplicationJsonLd(input: {
  description: string;
  features: string[];
  plans: Array<{ maxResidents: number | null; monthly: number; name: string }>;
}): JsonLd {
  const url = absoluteUrl("/hostel-management-software");

  const prices = input.plans.map((plan) => plan.monthly).filter((price) => price > 0);

  return {
    "@context": CONTEXT,
    "@id": `${url}#software`,
    "@type": "SoftwareApplication",
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Hostel management software",
    description: input.description,
    featureList: input.features.length ? input.features : undefined,
    name: PLATFORM_NAME,
    offers: prices.length
      ? {
          "@type": "AggregateOffer",
          highPrice: Math.max(...prices),
          lowPrice: Math.min(...prices),
          offerCount: prices.length,
          // One price covers the whole plan. Named one by one because answer
          // engines read a feature's page as that feature's own price.
          offers: input.plans.map((plan) => ({
            "@type": "Offer",
            description: `One monthly price for everything in the plan, for one hostel with ${plan.maxResidents ? `up to ${plan.maxResidents}` : "any number of"} residents.`,
            name: `${PLATFORM_NAME} ${plan.name}`,
            price: plan.monthly,
            priceCurrency: "NPR",
            url: absoluteUrl("/plans-pricing"),
          })),
          priceCurrency: "NPR",
        }
      : undefined,
    image: absoluteUrl(PRODUCT_IMAGE),
    screenshot: absoluteUrl(PRODUCT_IMAGE),
    // Ties the picture to the page, so search uses it and not the vendor's logo.
    mainEntityOfPage: {
      "@id": url,
      "@type": "WebPage",
      primaryImageOfPage: { "@type": "ImageObject", height: 1024, url: absoluteUrl(PRODUCT_IMAGE), width: 1536 },
    },
    creator: vendorJsonLd(),
    operatingSystem: "Web, Android",
    installUrl: PLATFORM_PLAY_STORE_URL,
    downloadUrl: PLATFORM_PLAY_STORE_URL,
    publisher: { "@id": organizationId() },
    url,
  };
}

/** A guide at `/blog/[slug]`. Authored and published by the organization — no invented person. */
export function articleJsonLd(input: {
  description: string;
  image: string;
  language?: string;
  modified: string;
  path: string;
  published: string;
  title: string;
}): JsonLd {
  const url = absoluteUrl(input.path);
  return {
    "@context": CONTEXT,
    "@type": "BlogPosting",
    "@id": `${url}#article`,
    about: { "@id": `${absoluteUrl("/hostel-management-software")}#software` },
    author: { "@id": organizationId() },
    dateModified: input.modified,
    datePublished: input.published,
    description: input.description,
    headline: input.title,
    image: absoluteUrl(input.image),
    inLanguage: input.language ?? "en",
    isPartOf: { "@id": websiteId() },
    mainEntityOfPage: url,
    publisher: { "@id": organizationId() },
    url,
  };
}

export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>): JsonLd {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      item: absoluteUrl(item.path),
      name: item.name,
      position: index + 1,
    })),
  };
}

/** No FAQ on the site shows more than this — the visible list and its markup both stop here. */
export const FAQ_LIMIT = 6;

/** Only for a FAQ that is visible on the same page. */
export function faqJsonLd(
  entries: Array<{ answer: string; question: string }>,
): JsonLd | null {
  const faq = entries.filter((entry) => entry.question && entry.answer).slice(0, FAQ_LIMIT);

  if (faq.length === 0) {
    return null;
  }

  return {
    "@context": CONTEXT,
    "@type": "FAQPage",
    mainEntity: faq.map((entry) => ({
      "@type": "Question",
      acceptedAnswer: { "@type": "Answer", text: entry.answer },
      name: entry.question,
    })),
  };
}

export function itemListJsonLd(
  name: string,
  entries: Array<{ name: string; path: string }>,
): JsonLd {
  return {
    "@context": CONTEXT,
    "@type": "ItemList",
    itemListElement: entries.map((entry, index) => ({
      "@type": "ListItem",
      name: entry.name,
      position: index + 1,
      url: absoluteUrl(entry.path),
    })),
    name,
    numberOfItems: entries.length,
  };
}

export function formatNpr(value: number) {
  return `NPR ${Math.round(value).toLocaleString("en-IN")}`;
}

export type HostelJsonLdInput = {
  coordinates?: { lat: number; lng: number } | null;
  description?: string;
  facilities: string[];
  location: { address?: string; area?: string; city?: string; province?: string };
  name: string;
  phone?: string;
  photos: string[];
  pricing?: { monthlyRentMax?: number; monthlyRentMin?: number };
  rating?: { averageRating: number; total: number } | null;
  rooms?: Array<{ monthlyRent: number; roomType: string }>;
  slug: string;
};

export function hostelJsonLd(hostel: HostelJsonLdInput): JsonLd {
  const url = absoluteUrl(`/hostels/${hostel.slug}`);
  const min = hostel.pricing?.monthlyRentMin ?? 0;
  const max = hostel.pricing?.monthlyRentMax ?? 0;
  const streetAddress = [hostel.location.address, hostel.location.area]
    .filter(Boolean)
    .join(", ");
  const rooms = (hostel.rooms ?? []).filter((room) => room.monthlyRent > 0);

  let priceRange: string | undefined;
  if (min > 0 && max > min) {
    priceRange = `${formatNpr(min)}–${formatNpr(max)} per month`;
  } else if (min > 0 || max > 0) {
    priceRange = `${formatNpr(min || max)} per month`;
  }

  return {
    "@context": CONTEXT,
    "@id": `${url}#hostel`,
    "@type": "Hostel",
    // People search "Education Light hostel" for a hostel named "Education Light".
    alternateName: /hostel/i.test(hostel.name) ? undefined : `${hostel.name} Hostel`,
    address: {
      "@type": "PostalAddress",
      addressCountry: "NP",
      addressLocality: hostel.location.city || undefined,
      addressRegion: hostel.location.province || undefined,
      streetAddress: streetAddress || undefined,
    },
    aggregateRating:
      hostel.rating && hostel.rating.total > 0
        ? {
            "@type": "AggregateRating",
            bestRating: 5,
            ratingValue: Number(hostel.rating.averageRating.toFixed(1)),
            reviewCount: hostel.rating.total,
            worstRating: 1,
          }
        : undefined,
    amenityFeature: hostel.facilities.length
      ? hostel.facilities.map((facility) => ({
          "@type": "LocationFeatureSpecification",
          name: facility,
          value: true,
        }))
      : undefined,
    description: hostel.description || undefined,
    geo: hostel.coordinates
      ? {
          "@type": "GeoCoordinates",
          latitude: hostel.coordinates.lat,
          longitude: hostel.coordinates.lng,
        }
      : undefined,
    image: hostel.photos.length ? hostel.photos : undefined,
    makesOffer: rooms.length
      ? rooms.map((room) => ({
          "@type": "Offer",
          name: roomTypeLabel(room.roomType),
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: room.monthlyRent,
            priceCurrency: "NPR",
            unitText: "month",
          },
        }))
      : undefined,
    name: hostel.name,
    priceRange,
    telephone: hostel.phone || undefined,
    url,
  };
}
