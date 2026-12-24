import type { GlyphName } from "@hostel/constants/glyphs";

import type { ShapeSpec } from "@/lib/shape";

/**
 * Every Website Config section the phone can edit, grouped like the web's
 * Website Config pages. The server owns the shape; a spec only adds words, the
 * choices a field allows and what a new row starts with.
 */

export type ConfigSection = { icon: GlyphName; key: string; spec: ShapeSpec; title: string };

const CONTENT_ROWS = {
  highlights: { label: "", value: "" },
  sections: { body: [""], icon: "sparkles", title: "" },
};
const CONTENT_PAGES = ["about", "offerProgram", "privacy", "registerHostel", "serviceProviders", "terms"];

const FAQ_ROW = { answer: "", question: "" };
const ICON = { hint: "shield, bed, wifi, sparkles…" };

export const CONFIG_GROUPS: { sections: ConfigSection[]; title: string }[] = [
  {
    sections: [
      {
        icon: "business",
        key: "identity",
        spec: {
          blanks: { supportLines: { note: "", phone: "" } },
          fields: {
            siteName: { hidden: true },
            tagline: {},
            supportEmail: {},
            supportPhone: {},
            supportLines: { label: "More help numbers" },
            address: {},
          },
        },
        title: "Contact & identity",
      },
      { icon: "home", key: "hero", spec: { fields: { headline: {}, subheadline: { multiline: true } } }, title: "Home page top" },
      { icon: "stats-chart", key: "stats", spec: { blanks: { stats: { label: "", suffix: "", value: "" } } }, title: "Numbers" },
      {
        icon: "shield-checkmark",
        key: "trustPoints",
        spec: { blanks: { trustPoints: { description: "", icon: "shield", title: "" } }, fields: { title: {}, description: { multiline: true }, icon: ICON } },
        title: "Why trust us",
      },
      {
        icon: "download",
        key: "apps",
        spec: {
          fields: {
            androidPlayUrl: { label: "Play Store link" },
            androidApkUrl: { label: "Android APK", upload: "siteFile" },
            demoVideoUrl: { label: "Demo video", upload: "siteFile" },
          },
        },
        title: "Apps & demo video",
      },
      { icon: "school", key: "questionCall", spec: { fields: { enabled: { label: "Shown to residents" }, label: {}, url: { label: "Link" } } }, title: "QuestionCall" },
      {
        icon: "mail",
        key: "email",
        spec: { fields: { senderName: {}, domain: { hint: "softmato.com, no @." }, replyTo: {} } },
        title: "Email senders",
      },
    ],
    title: "Site content",
  },
  {
    sections: [
      {
        icon: "document-text",
        key: "content",
        spec: {
          blanks: {
            ...Object.fromEntries(CONTENT_PAGES.flatMap((page) => Object.entries(CONTENT_ROWS).map(([key, row]) => [`${page}.${key}`, row]))),
            faq: FAQ_ROW,
          },
          fields: { answer: { multiline: true }, body: { label: "Paragraphs" }, icon: ICON, noteBody: { multiline: true } },
        },
        title: "Page content & FAQ",
      },
      {
        icon: "clipboard",
        key: "legal",
        spec: { fields: { body: { hint: "Empty shows the page written under Page content.", label: "Text", multiline: true }, updatedAt: { hint: "18 November 2026", label: "Last updated" } } },
        title: "Legal pages",
      },
      {
        icon: "search",
        key: "seo",
        spec: {
          blanks: {
            comparisons: { description: "", faq: [], intro: [""], name: "", rows: [], slug: "", stayWith: [""], title: "" },
            "comparisons.faq": FAQ_ROW,
            "comparisons.rows": { label: "", them: "", us: "" },
            modulePages: { description: "", headline: "", intro: [""], moduleId: "", slug: "" },
            "software.faq": FAQ_ROW,
            "software.sections": CONTENT_ROWS.sections,
            "software.steps": { body: "", title: "" },
          },
          fields: { answer: { multiline: true }, body: { multiline: true }, description: { multiline: true }, icon: ICON },
        },
        title: "SEO",
      },
    ],
    title: "Pages",
  },
  {
    sections: [
      {
        icon: "location",
        key: "locations",
        spec: { blanks: { locations: { areas: [""], city: "", enabled: true } }, fields: { city: {}, areas: {}, enabled: { label: "Shown" } } },
        title: "Cities & areas",
      },
      {
        icon: "sparkles",
        key: "facilities",
        spec: {
          blanks: { facilities: { enabled: true, icon: "sparkles", label: "", slug: "" } },
          fields: { label: { label: "Name" }, slug: { hint: "Hostels save this. Do not change a used one." }, icon: ICON, enabled: { label: "Offered to hostels" } },
        },
        title: "Facilities",
      },
    ],
    title: "Directory",
  },
  {
    sections: [
      {
        icon: "pricetag",
        key: "plans",
        spec: {
          blanks: {
            modules: { description: "", icon: "sparkles", id: "", name: "" },
            plans: {
              annualDiscountPercent: 0,
              ctaHref: "/register-hostel",
              ctaLabel: "Get started",
              description: "",
              eventDiscountPercent: 0,
              featured: false,
              halfYearlyDiscountPercent: 0,
              id: "",
              listingTier: null,
              maxBranches: 0,
              maxResidents: null,
              monthly: 0,
              name: "",
              portalAccess: { cooks: null, wardens: null },
            },
            "plans.listingTier": { label: "", note: "", slug: "", tone: "platinum" },
            services: { audience: [""], blurb: "", demo: { mobileAssetId: "", webAssetId: "" }, how: [""], module: "", name: "", plan: "", slug: "", what: [""], why: [""] },
          },
          fields: {
            "plans.name": {},
            "plans.monthly": { label: "Monthly price (Rs)" },
            "plans.listMonthly": { absent: "number", hint: "Struck through beside the price.", label: "Old monthly price (Rs)" },
            "plans.halfYearlyDiscountPercent": { hint: "%", label: "6 months off" },
            "plans.annualDiscountPercent": { hint: "%", label: "Annual off" },
            "plans.eventDiscountPercent": { hint: "%", label: "Offer off" },
            "plans.maxResidents": { label: "Residents", nullable: "No limit" },
            "plans.maxBranches": { label: "Extra branches" },
            "plans.portalAccess": { label: "Staff logins" },
            "plans.portalAccess.cooks": { nullable: "No limit" },
            "plans.portalAccess.wardens": { nullable: "No limit" },
            "plans.featured": { label: "Most chosen" },
            "plans.listingTier": { label: "Listing badge" },
            "plans.listingTier.tone": {
              options: [
                { label: "Platinum", value: "platinum" },
                { label: "Gold", value: "gold" },
              ],
            },
            "event.mode": {
              label: "Pricing",
              options: [
                { label: "Standard", value: "standard" },
                { label: "Offer running", value: "event" },
              ],
            },
            "event.endsOn": { hint: "A Bikram Sambat month, like 2083-06.", label: "Ends after" },
            event: { label: "Festival offer" },
            free: { label: "Free plan" },
            "services.addonYearly": { absent: "number", hint: "Sold alone to hostels on a smaller plan.", label: "Add-on price a year (Rs)" },
            "services.module": { hint: "The id of a module." },
            "services.plan": { hint: "The id of the smallest plan that has it." },
            mobileAssetId: { label: "App clip", upload: "clip" },
            webAssetId: { label: "Web clip", upload: "clip" },
            blurb: { multiline: true },
            icon: ICON,
          },
        },
        title: "Plans & pricing",
      },
      {
        icon: "ribbon",
        key: "lifetime",
        spec: {
          blanks: { offers: { planId: "", price: 0, seats: 0 } },
          fields: {
            enabled: { label: "Lifetime deal is on" },
            title: {},
            subtitle: { multiline: true },
            startsOn: { hint: "2026-12-31" },
            endsOn: { hint: "2026-12-31" },
            planId: { hint: "go, pro or max.", label: "Plan" },
            price: { label: "Price (Rs)" },
            seats: { hint: "0 means no limit." },
          },
        },
        title: "Lifetime deal",
      },
    ],
    title: "Money",
  },
];

export const configSection = (key: string) => CONFIG_GROUPS.flatMap((group) => group.sections).find((section) => section.key === key);
