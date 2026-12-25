import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ARTICLES } from "@/lib/articles";
import { FEATURE_TOPICS, MODULE_FAQ } from "@/lib/feature-topics";
import { DEFAULT_SEO } from "@/lib/platform-config/seo.defaults";
import { ROLE_PAGES } from "@/lib/role-pages";
import { SOFTWARE_FEATURES } from "@/lib/software-features";
import { brandedTitle } from "@/lib/seo";

/** The hand-written search pages: what a person cannot see broken by reading one file. */
const WEB = path.resolve(__dirname, "../..");

const PAGES = new Set([
  "/hostels", // lives in a route group
  ...ARTICLES.map((article) => `/blog/${article.slug}`),
  ...FEATURE_TOPICS.map((topic) => `/features/${topic.slug}`),
  ...Object.keys(MODULE_FAQ).map((slug) => `/features/${slug}`),
  ...ROLE_PAGES.map((role) => `/for/${role.slug}`),
  ...DEFAULT_SEO.comparisons.map((comparison) => `/vs/${comparison.slug}`),
]);

function isPage(href: string) {
  return PAGES.has(href) || existsSync(path.join(WEB, "src/app/(public)", href, "page.tsx"));
}

/** Letters as a reader sees them: a Nepali letter and its vowel sign are one. */
const letters = (text: string) => [...new Intl.Segmenter("ne").segment(text)].length;

describe("search pages", () => {
  it("link only to pages that exist", () => {
    const links = [
      ...ARTICLES.flatMap((article) => article.related),
      ...FEATURE_TOPICS.flatMap((topic) => topic.related),
      ...SOFTWARE_FEATURES,
    ].map((link) => link.href);

    expect(links.filter((href) => !isPage(href))).toEqual([]);
  });

  it("show only pictures that ship, and never from the closed guide", () => {
    const pictures = [
      ...ARTICLES.flatMap((article) => article.sections.flatMap((section) => section.image?.src ?? [])),
      ...FEATURE_TOPICS.map((topic) => topic.image),
    ];

    expect(pictures.filter((src) => src.startsWith("/guide") || !existsSync(path.join(WEB, "public", src)))).toEqual([]);
  });

  it("have titles and descriptions a results page shows whole", () => {
    const entries = [...ARTICLES, ...FEATURE_TOPICS, ...ROLE_PAGES];

    expect(entries.filter((entry) => letters(brandedTitle(entry.title)) > 65).map((entry) => entry.title)).toEqual([]);
    expect(entries.filter((entry) => letters(entry.description) > 165).map((entry) => entry.slug)).toEqual([]);
    expect(new Set(entries.map((entry) => entry.title)).size).toBe(entries.length);
  });
});
