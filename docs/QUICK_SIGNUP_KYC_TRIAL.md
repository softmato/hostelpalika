# Quick sign-up, KYC, free trial, plans

How a new hostel joins and what it is on at each step. This is the current rule;
the code is the source of truth where they disagree.

## 1. Sign-up — nothing is guessed

- One screen, app and website (`/register-hostel`): owner name, phone, hostel name
  (+ optional referral code). `POST /api/v1/public/hostels/quick-register`.
- It creates a **DRAFT** hostel with `kyc.required`, makes the account HOSTEL_ADMIN in
  place (no password rotation), and starts the trial. One unapproved hostel per account.
- **No defaults for the owner's choices.** Hostel type is not set (`hostelType` absent,
  API returns `null`); the dashboard shows "Choose hostel type", and KYC step 1 asks it.
  The city is empty too (it used to say Kathmandu); the map pin fills it in.

## 2. The free trial

- Length: Platform → Operations → `trialDays`. Every new hostel gets it — app, website,
  field-team filings.
- **What it includes:** everything up to the Max plan (`planState` → `trial`, no caps). No
  payment. After it: buy a plan, or carry on with Free. KYC approval only unlocks the
  locked features below — it does not change the plan.
- **What KYC still locks** until our team approves it (`kyc.required` and not APPROVED):
  open — Home, Rooms & floors, Food, Notices, Complaints, Repairs, Settings, KYC, Billing,
  Community. Frozen — adding residents, Finance, payments/claims, Expenses, Inventory,
  Reports, Bookings, Attendance, Night status, Wardens, Cooks, Push notices, Join link,
  Branches, Invite hostels. The server refuses frozen writes with 423 `KYC_REQUIRED`.
  The listing stays hidden until approval.
- **The KYC sheet**: the portal opens first, then a sheet dressed like "Update available":
  "Complete KYC: N steps", one line, Later / Start. App: once per cold open; website: once
  per browser session; both stop once the KYC is sent. The lock and notification offers wait
  for it. The trial's terms are in the welcome bell + email and in the guide.

## 3. KYC

- **Six required steps, in this order**, and until approval nothing else is on screen:
  `details` (who lives here, one tap) → `location` (pin + area + city) → `rates` → `photos`
  (3) → `documents` → `agreement`. The server sends them in this order and `percent` counts
  only these six. Facilities, rooms, food, rules, payments, payout and opening balance open
  after approval.
- One green button at a time: "Continue: <next step>", then "Send KYC". A required step left
  empty says what it wants; "Do it later" moves on.
- The pin: the map opens at the phone's own position (precise), the pin can only be put down
  zoomed in to the street, and it fills in area and city. A pin the server guessed from an
  address is only where the map opens; it does not count.
- English / नेपाली on every KYC screen: `packages/shared/src/constants/kyc-ne.ts`. The signed
  agreement is the English one. Changing its text fails `hostel-agreement-ne.test.ts` until
  the Nepali is updated too; meanwhile that section shows in English.
- Help on every step: call us (first number in Website Config), and the KYC film.
- Reminders until it is sent: bell + push, and email on day 1, day 3, then weekly
  (`kycEmailDue`), each naming only the next step. Opt-out topic `KYC_REMINDERS`.
- Submit → SUBMITTED, hostel PENDING_APPROVAL; editing stays open.
- Approve → APPROVED, VERIFIED, PUBLISHED (listing goes live already Verified), cook
  login + owner ID card, email + push. Reject / request documents → back to DRAFT with a note.

## 4. After the trial — which plan

| Situation | Plan | Effect |
|---|---|---|
| Trial running | **Free trial** | everything, no caps (KYC lock aside) |
| Trial over, KYC approved, paid plan live | that plan | its caps |
| Trial over, KYC approved, no paid plan | **Free** | `plans.free` caps (default 10 residents, 1 warden, 1 cook); over them → `overLimitGraceDays`, then read-only (`PLAN_OVER_LIMIT`) |
| Trial over, KYC not approved | — | portal closed except KYC + plan (423 `TRIAL_ENDED_KYC`) until approved |

Every hostel without a live paid plan is on Free (trial over, period lapsed, chosen but
unpaid). Hostels from before trials, with no plan, stay uncapped. Free months snapshotted
on old subscriptions are still honoured.

Reminders: email + push 3 days before the trial ends and on the last day. Every plan email
carries the signed 14-day pay link (`plan-pay-link.ts`) — it pays, it never signs in.

## Open

- ☐ Device pass (adb) for the app side: Register tile, quick form, welcome sheet, frozen
  lock, KYC screen, Billing trial line, KYC ✕ exit.
- ☐ Device + browser check of the 2026-12-23 change: six steps, map pin, KYC sheet, नेपाली.
- ☐ A lawyer reads the Nepali agreement text (`AGREEMENT_NE` in `kyc-ne.ts`).
