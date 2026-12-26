# Content roadmap and topic clusters

The content rules from `lib/articles.ts` apply to everything here: every product claim true today,
no invented statistics, quotes, authors or dates, no legal advice, answer first.

## Cluster 1 — Hostel management software (owner, commercial)

- **Pillar:** `/hostel-management-software` — hero, feature explorer (15 features), scale band,
  roles, module atlas, steps, plans, FAQ.
- **Landing pages:** `/features` + 9 module pages, `/plans-pricing`, `/register-hostel`,
  `/for/owners`.
- **Comparisons:** `/vs/excel-spreadsheets`, `/vs/paper-register`.
- **Supporting guides (live):**
  - ☑ `/blog/choose-hostel-management-software-nepal` — buyer's checklist
  - ☑ `/blog/collect-hostel-rent-esewa-khalti`
  - ☑ `/blog/hostel-billing-bikram-sambat-months`
  - ☑ `/blog/manage-multiple-hostel-branches`
  - ☑ `/blog/how-to-manage-a-hostel-in-nepal`
- **Next guides** (write in this order; each needs a real screenshot from `public/mockups`):
  1. Hostel admission form and join link — online joining, documents, deposit on one bill.
  2. Hostel expenses and petty cash — bill photos, cash handed to wardens, running balance.
  3. Night attendance and safety for student hostels — what parents expect, location never stored.
  4. Hostel inventory without a daily register — Bought / Send / Count.
  5. Hostel management for girls' hostels — parents, night status, SOS (only what the product does).
  6. Moving residents out cleanly — leaving date, last-month billing, deposit settlement.
- **Internal links:** every guide links the pillar (label "Hostel management software for Nepal")
  plus one feature on `/features#<slug>` and one sibling guide. The pillar links `/blog` from the footer.

## Cluster 2 — Finding a hostel (students and parents, local)

- **Pillar:** `/hostels` (now server-rendered with every listing).
- **Programmatic pages (live, data-driven):** `/hostels/in/{city}`, `/hostels/in/{city}/{area}`,
  `/hostels/in/{city}/{boys|girls}`, `/hostels/near/{college}`, `/hostels/{slug}`. Empty ones are
  `noindex` — keep that rule.
- **Guides to add:** "How to choose a hostel in Kathmandu" (checklist: verified listing, reviews
  from residents, food, distance to college, rules), "Hostel fees in Kathmandu — what the rent
  includes" (only from live listing data, computed, never typed in).

## Cluster 3 — Nepali-language

- `/hostel-management-software` already carries a Nepali paragraph (`lang="ne"`, sr-only).
- Next: a Nepali version of the pillar with `hreflang` alternates. Write in spoken Nepali with the
  English loanwords owners use (memory rule), and have the owner read it before it ships — no
  machine translation published unread.

## Programmatic SEO — what is and is not worth it

- **Yes (already built):** city/area/type/near pages from live listings — each has unique data
  (hostels, rents, counts). Grows automatically as hostels join.
- **Maybe:** `/hostel-management-software/{city}` — only if a city page can show something real
  and different (live hostels on the platform there, local payment notes). Until then it would be
  a doorway page; don't build.
- **No:** feature × city or role × city matrices — duplicate templates with swapped words.
