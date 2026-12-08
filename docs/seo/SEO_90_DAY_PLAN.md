# SEO growth plan

Named for the 90-day window the owner asked for, but ordered the way this project plans work: by
**sequence and dependency, not by day counts** (CLAUDE.md). Each stage starts when the one before
it has shipped or its data exists. No ranking is guaranteed; progress is judged by the numbers in
the monthly report.

## Stage 1 — Make what exists count (code: done in this pass)

- ☑ `/hostels` server-renders every listing (was a skeleton to crawlers).
- ☑ Visible owner section on the home page with real product screens.
- ☑ Pillar page: feature explorer, small-to-large/branches band, hero with the product mockup.
- ☑ Titles/descriptions trimmed to display length; three new owner FAQs (automatic billing,
  large hostels/branches, managing from anywhere).
- ☑ Five owner guides at `/blog` with BlogPosting + Breadcrumb + FAQ schema, in sitemap and
  llms.txt.
- ☑ llms.txt / llms-full.txt explain every feature.

**Depends on owner:** deploy; then clear any saved Website Config → SEO fields that override the
new defaults (titles, descriptions, software FAQ).

## Stage 2 — Get counted (owner, outside the code)

Starts after the deploy. In this order:

1. Google Search Console: Domain property, submit `sitemap.xml`, URL Inspection → Request indexing
   for `/`, `/hostel-management-software`, `/hostels`, `/blog` and the five guides.
2. Bing Webmaster Tools: import from Search Console, submit the sitemap.
3. Google Business Profile for HostelPalika (Softmato, Kathmandu) — same name, address and phone as
   the footer; link the pillar page.
4. GA4 (or Vercel Analytics) with two conversions: `register-hostel` submitted, plan checkout
   started. Without these, organic *customers* can't be measured — only visits.
5. A PageSpeed Insights API key (free) so CWV can be checked from scripts; field data comes from
   Search Console's Core Web Vitals report once there is traffic.

## Stage 3 — Earn authority (owner + team; the actual gap to Sajilo)

Ethical only: no bought links, no link farms, no automated outreach.

- **Nepali tech press:** a launch/feature story to ictframe, TechPana, Gadgetbyte, Nepali Telecom —
  Kaha App got its hostel coverage this way. Angle: eSewa/Khalti proof checking or branches,
  with real screenshots.
- **Nepal Hostel Association (NeHA)** and city hostel associations: demo, member offer, listing
  on their site.
- **Software directories:** Capterra, G2, GetApp, SaaSworthy, SoftwareSuggest, Product Hunt —
  same name, description and URL everywhere (entity consistency).
- **Onboarded hostels:** the existing Link to Us feature (`hostel-backlinks`) — ask each live
  hostel to link its HostelPalika page from its own site/Facebook.
- **Colleges near listed hostels:** student-accommodation resource pages linking
  `/hostels/near/{college}`.
- **YouTube:** every guide video description links the pillar page (social profiles already
  `sameAs`).
- **Softmato.com:** product page links `hostelpalika.com` (done per memory) — keep it.

## Stage 4 — Widen the cluster (code, after Stage 2 data shows impressions)

- Next six guides in [CONTENT_ROADMAP.md](CONTENT_ROADMAP.md), in order.
- Nepali pillar page with `hreflang`, after owner reads the copy.
- Decide audit item 8 (`/plans-pricing/<service>` indexing) from Search Console: pages with
  impressions stay; zero-impression ones get `noindex,follow`.
- IndexNow ping (Bing) when a hostel goes live or a guide is published.
- Re-test the pillar title (price-forward variant) only after enough impressions to compare CTR.

## Monthly report

Fill from Search Console / GA4 / Bing; leave a cell blank rather than estimate.

| Metric | Source | Last month | This month |
|---|---|---|---|
| Organic clicks / impressions / CTR / avg position | GSC | | |
| Non-brand clicks (exclude "hostelpalika", "hostel palika") | GSC query filter | | |
| Position for "hostel management software in nepal" | GSC | | |
| Indexed pages vs sitemap URLs | GSC Pages | | |
| Organic `register-hostel` submissions | GA4 | | |
| Organic plan checkouts | GA4 | | |
| Top 10 landing pages by clicks | GSC | | |
| Core Web Vitals (LCP / INP / CLS, mobile) | GSC CWV | | |
| Referring domains | GSC Links | | |
| New guides published | repo | | |
