"use client";

import Image from "next/image";
import Link from "next/link";

import { PLATFORM_NAME, PLATFORM_VENDOR, PLATFORM_VENDOR_URL } from "@hostel/shared/brand/brand";

import { BrandMark, PlatformCredit } from "@/components/brand-mark";
import { GooglePlayBadge } from "@/components/google-play-badge";
import { Globe } from "@/components/icons";
import { useClientBrand, useSiteConfig } from "@/components/site-config-provider";
import { locationSlug } from "@/lib/hostel-locations";
import { socialProfiles } from "@/lib/platform-config/site-config.defaults";
import { ROLE_LINKS } from "@/lib/role-links";

/**
 * The footer every public page shares.
 *
 * It used to live inside the home page alone, so no other page linked anywhere
 * but its own header. For people that was a dead end at the bottom of a page;
 * for search engines it meant the city pages, the software page and the
 * comparisons were reachable only from the sitemap. Every group here is a set
 * of real destinations, and each follows the owner's feature flags — a surface
 * switched off in Website Config is not advertised down here.
 */

const CITY_LINKS = 6;

/** Brand marks as 24x24 paths: the icon set holds no company logos. */
const SOCIAL_PATHS: Record<string, string> = {
  Facebook:
    "M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.09 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.69.24 2.69.24v2.97h-1.52c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.09 24 18.1 24 12.07z",
  Instagram:
    "M7 0h10a7 7 0 0 1 7 7v10a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7V7a7 7 0 0 1 7-7zm0 2.4A4.6 4.6 0 0 0 2.4 7v10A4.6 4.6 0 0 0 7 21.6h10a4.6 4.6 0 0 0 4.6-4.6V7A4.6 4.6 0 0 0 17 2.4zM12 5.8a6.2 6.2 0 1 1 0 12.4 6.2 6.2 0 0 1 0-12.4zm0 2.4a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6zm6.4-4.1a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z",
  LinkedIn:
    "M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z",
  TikTok:
    "M12.53.02C13.84 0 15.14.01 16.44 0c.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z",
  X: "M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.41l-5.8-7.58-6.64 7.58H.46l8.6-9.83L0 1.15h7.59l5.24 6.93zm-1.29 19.5h2.04L6.49 3.24H4.3z",
  YouTube:
    "M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8zM9.6 15.6V8.4l6.2 3.6z",
};

export function PublicFooter() {
  return useClientBrand() ? (
    <footer className="border-t border-border py-6 text-center">
      <PlatformCredit />
    </footer>
  ) : (
    <SiteFooter />
  );
}

function SiteFooter() {
  const { features, identity, locations, seo, social: savedSocial } = useSiteConfig();
  const social = socialProfiles(savedSocial);

  const socialLinks = (
    [
      ["Facebook", social.facebook],
      ["Instagram", social.instagram],
      ["YouTube", social.youtube],
      ["TikTok", social.tiktok],
      ["X", social.x],
      ["LinkedIn", social.linkedin],
      ["Website", social.website],
    ] satisfies Array<[string, string]>
  ).filter(([, href]) => Boolean(href));

  const groups: Array<{ links: Array<[string, string]>; title: string }> = [
    {
      links: [
        ["Browse hostels in Nepal", "/hostels"],
        ...locations
          .slice(0, CITY_LINKS)
          .map((location): [string, string] => [
            `Hostels in ${location.city}`,
            `/hostels/in/${locationSlug(location.city)}`,
          ]),
        ["All cities", "/hostels/in"],
        ["Hostels near colleges", "/hostels/near"],
        ["Hostel map", "/map"],
        ...(features.compare ? [["Compare hostels", "/compare"] as [string, string]] : []),
      ],
      title: "Find a hostel",
    },
    {
      links: [
        ["Hostel management software", "/hostel-management-software"],
        ["Features", "/features"],
        ["Plans & pricing", "/plans-pricing"],
        ["Native Branding", "/native-branding"],
        ["User guide", "/guide"],
        ["Guides for owners", "/blog"],
        ["Recharge your hostel", "/plans-pricing/checkout"],
        ...(features.publicRegistration
          ? [["List your hostel", "/register-hostel"] as [string, string]]
          : []),
        ...seo.comparisons.map((comparison): [string, string] => [
          `${PLATFORM_NAME} vs ${comparison.name}`,
          `/vs/${comparison.slug}`,
        ]),
      ],
      title: "For hostel owners",
    },
    {
      // Every person a hostel runs on, by the name they search with.
      links: ROLE_LINKS.map((page): [string, string] => [
        `For ${page.label.toLowerCase()}`,
        `/for/${page.slug}`,
      ]),
      title: "The app",
    },
    {
      links: [
        ["About us", "/about"],
        ["Contact", "/contact"],
        ["Become a creator", "/creators/join"],
        ["Community", "/community"],
        ...(features.serviceProviderSignup
          ? [["Service providers", "/service-providers"] as [string, string]]
          : []),
        ["Log in", "/login"],
      ],
      title: "Company",
    },
  ];

  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-[1448px] gap-10 px-6 py-12 lg:grid-cols-[1.1fr_2.4fr]">
        <div>
          <Link aria-label={PLATFORM_NAME} className="inline-flex items-center" href="/">
            <BrandMark adaptive className="h-10" />
          </Link>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
            {identity.tagline ||
              "Hostels in Nepal, and the hostel management system that runs them."}
          </p>

          <div className="mt-5 space-y-2 text-sm font-medium text-muted-foreground">
            {identity.supportPhone ? (
              <a
                className="block transition hover:text-primary"
                href={`tel:${identity.supportPhone.replace(/\s/g, "")}`}
              >
                {identity.supportPhone}
              </a>
            ) : null}
            {identity.supportEmail ? (
              <a
                className="block transition hover:text-primary"
                href={`mailto:${identity.supportEmail}`}
              >
                {identity.supportEmail}
              </a>
            ) : null}
            {identity.address ? <p>{identity.address}</p> : null}
          </div>

          {socialLinks.length > 0 ? (
            <div className="mt-5 flex flex-wrap gap-3 text-muted-foreground">
              {socialLinks.map(([label, href]) => (
                <a
                  aria-label={label}
                  className="grid size-10 place-items-center rounded-full border border-border transition hover:border-primary/50 hover:text-primary"
                  href={href}
                  key={label}
                  rel="me noreferrer noopener"
                  target="_blank"
                  title={label}
                >
                  {SOCIAL_PATHS[label] ? (
                    <svg aria-hidden className="size-[18px] fill-current" viewBox="0 0 24 24">
                      <path d={SOCIAL_PATHS[label]} />
                    </svg>
                  ) : (
                    <Globe aria-hidden className="size-[18px]" />
                  )}
                </a>
              ))}
            </div>
          ) : null}

          <GooglePlayBadge className="-ml-2.5 mt-4 block w-fit" />

          <a
            className="mt-6 inline-flex items-center gap-3 rounded-xl border border-border bg-white px-3.5 py-2 text-xs font-semibold text-neutral-600 transition hover:border-primary/50"
            href={PLATFORM_VENDOR_URL}
            rel="noopener"
            target="_blank"
          >
            A product of
            <Image
              alt={PLATFORM_VENDOR}
              className="h-9 w-auto"
              height={776}
              src="/brand/softmato.png"
              width={1032}
            />
          </a>
        </div>

        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 md:grid-cols-4">
          {groups.map((group) => (
            <div key={group.title}>
              <p className="text-sm font-extrabold text-foreground">{group.title}</p>
              <ul className="mt-4 space-y-3">
                {group.links.map(([label, href]) => (
                  <li key={href}>
                    <Link
                      className="text-sm font-medium text-muted-foreground transition hover:text-primary"
                      href={href}
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-border">
        <div className="mx-auto flex max-w-[1448px] flex-col gap-3 px-6 py-5 text-xs font-medium text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {PLATFORM_NAME} · A product of{" "}
            <a
              className="font-semibold hover:text-primary"
              href={PLATFORM_VENDOR_URL}
              rel="noopener"
              target="_blank"
            >
              {PLATFORM_VENDOR}
            </a>
          </p>
          <div className="flex gap-4">
            <Link className="hover:text-primary" href="/privacy">
              Privacy
            </Link>
            <Link className="hover:text-primary" href="/terms">
              Terms
            </Link>
            <Link className="hover:text-primary" href="/refund-policy">
              Refunds
            </Link>
            <Link className="hover:text-primary" href="/how-booking-works">
              Booking
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
