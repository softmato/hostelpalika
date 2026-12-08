# SEO audit — hostelpalika.com

Audited 2026-12-07 against the live site (curl as Googlebot, 15 key URLs, robots.txt, sitemap.xml)
and the code in `apps/web`. Older work and the per-item tracker live in [`docs/SEO.md`](../SEO.md);
what changed because of this audit is in [SEO_IMPLEMENTATION_LOG.md](SEO_IMPLEMENTATION_LOG.md).

**Not measured here:** Core Web Vitals. The PageSpeed Insights API refused (shared keyless daily
quota exhausted) and there is no Search Console, GA4 or Bing Webmaster access from this repo. Every
CWV, impression, CTR and ranking figure below is therefore *unknown*, not good. See
[Measurement](#measurement) for what to connect.

## Stack, rendering, indexability

| Area | Finding |
|---|---|
| Framework | Next.js 16 App Router (`apps/web`), Vercel. Public pages are server components with ISR (`revalidate`, `HOSTELS_TAG`). |
| Metadata | Every page builds metadata through `pageMetadata()` (`lib/seo.ts`); titles/descriptions are editable at Platform → Website Config → SEO, shipped text in `lib/platform-config/seo.defaults.ts`. Canonical, OG, Twitter and `og:image` (`/og`, HMAC-signed) on every audited page. `lang="en"`. |
| robots.txt | `app/robots.ts`. Private portals, `/api/`, `/pay/` disallowed; public hostel API and `/api/v1/files/` allowed on purpose (Google's renderer obeys robots.txt). Sitemap declared. Correct. |
| Sitemap | `app/sitemap.ts`, 127 URLs: core pages, 37 hostel + city/area/near pages (computed from live listings, empty ones `noindex`), 9 feature pages, 5 role pages, 2 comparisons, 9 guide chapters, 49 `/plans-pricing/<service>` pages. Only 30 URLs carry `lastmod`. |
| Status codes | 404 returns 404. `http://`, `www.` and trailing-slash variants 308 to the canonical. `/hostel-management-system` 308s to `/hostel-management-software`. |
| Structured data | Organization (+ `sameAs`, Softmato as `parentOrganization`/creator), WebSite + SearchAction site-wide; SoftwareApplication + AggregateOffer on the software and pricing pages; Hostel/LodgingBusiness + Offer + GeoCoordinates on hostel pages; BreadcrumbList, FAQPage (≤ 6 Q), ItemList, CollectionPage/TechArticle (guide). No ratings anywhere — correct, none are invented. |
| Images | `next/image`, alt text present on every audited page (0 missing). |

## Findings by priority

### Critical

1. **`/hostels` served a skeleton to crawlers** — 14 words, no `<h1>`, no hostel links. The page
   titled "Best Hostels in Nepal" was invisible. Cause: `useSearchParams()` in the body of
   `PublicHostelListingPage` (`app/_components/public-hostel-listing-page.tsx`) made the whole
   Suspense boundary client-only, and the list was fetched client-side. **Fixed** — see log.
2. **The home page's owner story was entirely `sr-only`** (`home-platform-section.tsx`). Google
   gives hidden text little or no weight, so to Google the home page was only a hostel finder,
   and the product a buyer searches for ("hostel management software") was barely on it. **Fixed**:
   a visible section with the product screens and six features.
3. **Authority, not on-page, is why Sajilo Hostel outranks us.** Their home page has ~550 words,
   no canonical and only WebSite schema; ours has 4,300 words, SoftwareApplication, FAQ, nine
   feature pages and two comparisons. What they have is age, links and mentions. Code can't fix
   this; the off-page plan in [SEO_90_DAY_PLAN.md](SEO_90_DAY_PLAN.md) can.

### High

4. **Titles too long to show in full** — software page 82 chars, `/hostels` 87, home description
   212. Google cuts at ~60 chars / ~155–160 chars, dropping the brand or the point. **Fixed** in
   `seo.defaults.ts`. A saved Website Config → SEO section overrides these defaults — clear those
   fields after deploy or the old text stays live.
5. **No supporting content.** `/blog` was a `noindex` placeholder with invented posts, so the
   pillar page had no cluster around it and AI answer engines had no owner-question pages to
   cite. **Fixed**: five real guides at `/blog/*` with BlogPosting schema.
6. **Feature explanations were thin and partly hidden.** Branches, automatic billing, rent
   collection, payment checks and remote management were never explained in plain visible words
   on the pillar page. **Fixed**: feature explorer (15 features) and a "small to large / branches /
   anywhere" band.
7. **Internal anchor text** — the footer linked the pillar page as "Hostel management system";
   the losing query is "hostel management software". **Fixed** (footer anchor; guides link back
   with descriptive anchors).

### Medium

8. **49 `/plans-pricing/<service>` pages** (~440 words, one template). Useful as plan detail, but
   close to the `/features/*` pages in topic and thin individually — risk of cannibalising
   "hostel billing software" etc. Recommendation: keep indexable only those with a walkthrough
   video or extra copy; `noindex,follow` the rest, or fold them into the matching `/features/*`
   page. Not changed yet (owner decision: these are also the plan catalogue).
9. **HTML weight** — 380–525 KB per page (RSC payload duplicates content). TTFB 520–880 ms as
   Googlebot. Not a ranking blocker but worth trimming once CWV field data exists.
10. **Home `<h1>`** is "Find a hostel you can actually trust" — fine for students, carries no
    keyword. Leave until Search Console shows which queries the home page actually wins.
11. **`/register-hostel` `<h1>` read "Become a Partnerwith HostelPalika"** (no space between
    lines). **Fixed.**
12. **`lastmod`** only on 30/127 sitemap URLs. Add only where a real modified date exists (it is
    now set for guides); don't fake it.

### Low

13. `http://www` → `https://www` → apex is two hops (Vercel domain config). Make `http://www`
    308 straight to `https://hostelpalika.com`.
14. FAQPage rich results are limited to government/health sites since 2023; the FAQ markup still
    helps understanding but should not be expected to show stars or dropdowns.
15. No IndexNow ping for Bing/Yandex when a hostel goes live (see plan).

## Competitive disadvantages, ranked

1. Domain age and zero third-party links/mentions (Sajilo, Nepali Hostels and Kaha have press or
   associations; aryanpariyar.com.np publishes a "buyer's guide" that ranks for our terms).
2. No Google Business Profile / brand panel yet (team action in `docs/SEO.md`).
3. Brand spelling — "hostelpalika" is still a word Google corrects rather than an entity it knows.
4. (Fixed now) crawlable listing page, visible owner story, supporting articles.

## Measurement

Missing access: Google Search Console, GA4, Bing Webmaster Tools, a PageSpeed Insights API key.
Connect those (owner) and the monthly report in [SEO_90_DAY_PLAN.md](SEO_90_DAY_PLAN.md#monthly-report)
can be filled from real data.
