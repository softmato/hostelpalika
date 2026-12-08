# SEO implementation log

Newest first. Each entry: what changed, where, and why. Pending items carry a ☐.

## 2026-12-07 — first pass

### Technical
- **`/hostels` renders on the server.** `app/(public)/hostels/(listing)/page.tsx` reads the listing
  with `serverApi` (tag `HOSTELS_TAG`) and passes it as `initialHostels`; `useHostels(params, initial)`
  (`hooks/use-hostels.ts`) uses it as `initialData` for the unfiltered query only. The deep-link
  filter seeding moved into its own `DeepLinkFilters` Suspense island, so `useSearchParams` no
  longer turns the page client-only. The persisted compare tray hydrates empty
  (`useSyncExternalStore`) to match the server HTML.
- **Titles/descriptions** (`lib/platform-config/seo.defaults.ts`): software title →
  "Best Hostel Management Software in Nepal"; `/hostels` title shortened; home description cut
  from 212 to ~155 chars; About title names what the company is.
- **`/register-hostel` `<h1>`** gets the missing space ("Partner with").
- **Footer** anchor "Hostel management system" → "Hostel management software"; adds
  "Guides for owners" → `/blog`.
- **Sitemap** lists `/blog` and every guide with a real `lastModified`.

### On-page
- **Pillar page** (`app/_components/public-software-pages.tsx`): new `SoftwareHero`
  (`software-hero.tsx`, Softmato's smoke shader retinted to brand green, real portal + app mockup,
  floating facts, eSewa/Khalti marks, size tiles), `SoftwareFeatureExplorer`
  (`software-feature-explorer.tsx`, React Bits OptionWheel on desktop, chips on phones, all 15
  panels in the HTML) and `SoftwareScaleBand` (`software-scale-band.tsx`, React Bits SideRays).
- **Feature copy** lives once in `lib/software-features.ts` and feeds the explorer, the home card
  stack, SoftwareApplication `featureList` and llms.txt.
- **Home** (`home-platform-section.tsx`): visible owner section — six features in a list that stays
  in step with a React Bits CardSwap of product screens; moved below Featured hostels. The long
  role/benefit copy stays as `sr-only` support.
- **Owner FAQ**: three new questions placed in the first six (the ones marked up and shown):
  automatic billing, large hostels/branches, managing from anywhere. Schema cap raised 24 → 32
  (`site-config.validation.ts`).

### Content / AEO
- **`/blog`** is no longer a `noindex` placeholder with invented posts: five real guides
  (`lib/articles.ts`, `app/(public)/blog/**`, `app/_components/public-articles.tsx`), each with a
  "Short answer" block, sections, FAQ, related links and an owner CTA. Placeholder component
  `public-blog-page.tsx` deleted.
- **Schema:** `articleJsonLd` (BlogPosting, authored/published by the Organization, `about` the
  SoftwareApplication) in `lib/json-ld.ts`; ItemList on `/blog`.

### GEO
- **llms.txt** gains "What the hostel management software does" (15 features) and "Guides for hostel
  owners"; **llms-full.txt** gains "Each feature, explained" with points.

### Vendored components
- `components/react-bits/{option-wheel,side-rays,card-swap}.{tsx,css}` — typed ports. Departures
  noted in each header (wheel releases page scroll at its ends; items hidden until placed; CardSwap
  has no hugeicons/sample cards, `theme="auto"` on site tokens, `show(index)` on the handle).
- `components/smoke-canvas.tsx` — from softmato.com, retinted, follows `.dark`.

### Checks
- `tsc --noEmit` clean; ESLint clean on every touched file; `seo.test.ts`, `llms-txt.test.ts`,
  json-ld tests pass. `guide-lock.test.ts` has 3 failures that also fail on `HEAD` (pre-existing,
  from the guide-opening commit) — not touched here.
- Not done: browser check (owner checks in their browser), CWV measurement (no PSI quota/API key).

### Pending
- ☐ Owner: deploy; clear overriding Website Config → SEO fields.
- ☐ Owner: Stage 2 accounts (GSC, Bing, GBP, GA4) — `SEO_90_DAY_PLAN.md`.
- ☐ Decide `/plans-pricing/<service>` indexing (audit item 8) from GSC data.
- ☐ Nepali pillar page (needs owner read-through).
- ☐ IndexNow ping.
