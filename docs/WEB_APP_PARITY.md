# Web and app: one product, same features

Scan of 2026-12-23. Every API route (678), every request field and every button
label was compared between `apps/web` and `apps/mobile`, then each difference was
checked in the code. Work one item at a time: code → verify → flip `☐` to `☑`
(`◐` + a note for partial).

**The rule** (root `CLAUDE.md`): a feature is done when it is in the web **and**
in the app. Same feature, not same layout. `npm run parity` lists every API route
that only one side calls; the only allowed ones are in
`scripts/web-app-parity.json`, each with its reason.

## 1. In the app, missing on the web

| | # | Who | What is missing on the web |
|---|---|---|---|
| ◐ | W1 | Hostel | **Supply store**: shop, search, cart, checkout, my orders, cancel. Built, and closed on both sides until `STORE_OPEN` (`packages/shared/src/constants/store.ts`) is on; never run against real products |
| ☑ | W2 | Cook | Kitchen inventory: enter what was used, thrown away, undo |
| ☑ | W3 | Cook | Add an expense, my expenses, cancel one |
| ☑ | W4 | Cook | Who is eating (residents), food-ready history |
| ☑ | W5 | Hostel | Void a bill; Voided & waived list; restore a bill or a fine |
| ☑ | W6 | Hostel | Notices: edit, category, who sees it, publish on, expires on, expire now |
| ☑ | W7 | Hostel | Supplier page: bills, edit, cancel a payment |
| ☑ | W8 | Hostel | Staff cash box: give cash, history; read a bill photo into the expense form |
| ☑ | W9 | Hostel | Repairs: change provider, notes thread |
| ☑ | W10 | Resident | My room: see it, ask for another room |
| ☑ | W11 | Resident | Credit score |
| ☑ | W12 | Resident | Night status history |
| ☑ | W13 | Resident | Past SOS alerts |
| ☑ | W14 | Resident | Voice note on a complaint |
| ☑ | W15 | Everyone | Notification settings: push, quiet hours, mute a kind, emails |
| ☑ | W16 | Provider | Mark a job contacted or complete |
| ☑ | W17 | Hostel | Backup: recovery key, restore |
| ☑ | W18 | Resident | Record my location for attendance |
| ☑ | W19 | Hostel | A resident's own fee with a reason; days away |
| ☑ | W20 | Everyone | Dates in BS or AD |
| ☑ | W21 | Hostel | Set, change or clear a resident's leaving day |
| ☑ | W22 | Public | Map: hostels near my college or office; tell the hostel I am coming |

## 2. On the web, missing in the app

| | # | Who | What is missing in the app |
|---|---|---|---|
| ☑ | A1 | Hostel | Generate a month's bills for everyone |
| ☑ | A2 | Hostel | Export the residents list; filter by room type and kind |
| ☑ | A3 | Hostel, resident | Extra logins (access logins): create, copy, revoke |
| ☑ | A4 | Hostel | Delete a branch |
| ☑ | A5 | Hostel | Food: fill with the sample menu |
| ☑ | A6 | Hostel | KYC: copy documents from another branch |
| ☑ | A7 | Hostel | Reverse a payment: false alarm, neither side has the button |
| ☑ | A18 | Hostel | Hide or show an expense category |
| ☑ | A19 | Hostel | Papers our team asked for: upload and send back |
| ☑ | A20 | Public | Compare: matches for you; become a creator |
| ☑ | A8 | Everyone | Dismiss a "needs you" notification |
| ☑ | A9 | Everyone | Saved hostels kept on the account, not only on the phone |
| ☑ | A10 | Public | A hostel page view is counted |
| ☑ | A11 | Public | Search in plain words ("girls hostel near KU under 10k") |
| ☑ | A12 | Public | Talk to an expert |
| ☑ | A13 | Public | Check a receipt |
| ☑ | A14 | Everyone | Guide: was this useful? |
| ☑ | A15 | Everyone | Keep my account (cancel a deletion): an email link, see §5 |
| ☑ | A16 | Public | Reviews on a hostel's page |
| ☑ | A17 | Community | Sponsors |

## 3. Platform owner: on the web, missing in the app

| | # | What is missing in the app |
|---|---|---|
| ☑ | P1 | Support: open a hostel's portal, sessions, end one |
| ☑ | P2 | Supply store catalogue: products, departments, delivery and fees |
| ☑ | P3 | Sponsors |
| ☑ | P4 | Offer program: perks, give, settle |
| ☑ | P5 | Referrals: creator coupons, payout requests, hostel program |
| ☑ | P6 | Bookings: cancel, pause a hostel, booking settings |
| ☑ | P7 | Platform admins; operations settings; call-out charges; agent commission and payout |
| ☑ | P8 | Announcement to hostels; notice to chosen hostels; sheet message |
| ☑ | P9 | Reports and export |
| ☑ | P10 | Website config: site content, locations, facilities, plans, page content, SEO, legal |
| ☑ | P11 | Listings: erase an archived hostel |
| ☑ | P12 | Guide votes, QuestionCall numbers, backup status |
| ☑ | P14 | Every hostel's payments; which web sidebar people use |
| ☑ | P13 | Platform moderators get the platform tabs (they land on Browse today) |

## 4. Portals the app does not have

| | # | What |
|---|---|---|
| ☑ | T1 | Field team: my desk, register a hostel, its residents |
| ☑ | C1 | Creator: earnings, coupon, payout |

## 5. Only on one side, on purpose

Each has a reason from outside this repo.

- **Paying a HostelPalika plan or add-on** — web only. Google Play does not allow
  the app to take or point to that payment.
- **Native Branding: its price, the package builder and Contact sales** — web only,
  for the same Google Play reason. The app's page says what it is and no more.
- **Fingerprint, answers from the notification shade, receipts shared from another
  app, QR scanning with the camera** — app only. The phone does these.
- **Web push keys, email links (verify, unsubscribe, reset), payment return pages,
  webhooks** — web only. They are web addresses by nature.
- **Blog, SEO landing pages, plans marketing** — web only. They exist for Google.
- **Field agent takes the money online (QR, prepayment)** — web only, for the same
  Google Play reason. In the app an agent registers a hostel with cash.
- **Cancel an account deletion, accept a platform invitation** — web only. Both
  open from an email link.
- **Community: popular hostels, trending tags, guidelines card** — web only. They
  fill the side column a phone does not have.
