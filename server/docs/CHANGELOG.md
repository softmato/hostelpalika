# CHANGELOG.md — server/

Newest first. One entry per closed phase gate, plus any decision that changes
these docs.

## [Native Branding is billed from the day we put it live] — 2026-12-26

### Changed (Go; state rules also in TS)
- A client never goes live by itself. Paid in full, it waits for `POST /platform/native-brands/:hostelId/go-live`, which starts and
  bills the first period. 409 `NATIVE_APP_NOT_OUT` while its package has an Android app that is not on Google Play.
- `POST /platform/native-brands/:hostelId/preview` takes `all: true`: open to everybody before that day, free, or closed again.
  409 `NATIVE_NOT_APPROVED` until it is approved and the setup is paid. New state `OPEN`; `GET /public/brand` says `LIVE` for it.

## [What four reviewers found in Native Branding] — 2026-12-24

### Fixed (Go and TS; the whole list is in `docs/NATIVE_BRANDING.md` K3)
- On a client's address: 403 `ORIGIN_NOT_ALLOWED` for a write from another site; 403 `OUR_ADDRESS_ONLY` for a temporary login,
  or a new person's first password, when they also have another hostel; 503 `BRAND_NOT_READ` while the brand list was never
  read. The notification list, its counts and "read all" keep to that client's hostels, and `ResolveOwned` answers
  `ACCOUNT_NOT_HERE` for any other hostel of the same owner.
- A password reset asked there opens on ours for somebody with another hostel too.
- `POST /platform/native-brands/:hostelId/go-live`: 409 `NATIVE_FIRST_PERIOD_SHORT` while the first period was paid at a lower price
  than today's. The bill for that period then is the difference. Open bills are made again also when a client is switched on, when
  a proof is refused, and every morning. 503 `NATIVE_BILL_NOT_CHANGED`: the price is saved, the open bill not yet.
- The plans section is refused when a Native Branding package would cost nothing. Saved lists are still read.
- Mail: a mail domain that never worked holds nothing; `native-mail` also looks at clients' web addresses (`web.status` `BROKEN`
  after two misses, links on ours until it answers); each send has an `Idempotency-Key`; one refused address no longer loses its
  page of 100; a client's name replaces ours in the subject and text of its own mail.
- `GET /public/brand` has `host` beside `state`. Push: an urgent message rings in our app and the client's; browsers never
  count as one device.

## [A client's mail is in its own name, from any address] — 2026-12-24

### Changed (Go and TS)
- A live Native Branding client's own mail now has its name in the From line and its support email as the reply address also when
  it leaves from our address: a package without `mail`, its urgent mail while its own domain is broken, and Brevo. Before, those
  said HostelPalika. The name on top, the button and the links are in the client's colour, no longer our green. The address
  itself does not change. HostelPalika's own mail (`Ours`) is as it was.
- `PUT /platform/native-brands/:hostelId/mail` also takes the client's own domain (`wowresidency.com`), not only a name under it.
  Ours and softmato.com are refused as before, and so is a public ending such as `com.np`.
## [Fewer mails] — 2026-12-24

### Changed (Go and TS; owner, 2026-12-24)
- A resident gets one "please pay" email a week, about every bill they have to pay (`feesUnpaid` when there are several).
  Before, each bill had its own ladder, and somebody with three bills got a mail every day or two. Bell and push are as before.
  `residents.feeMailedAt` is their last one; it is written only when the mail left.

### Added
- Addresses that do not work: Resend's suppression list is copied every hour into `emailpreferences.deadAt`, nothing but
  security and urgent mail is sent there, and the hostel is told whose email to correct (`docs/EMAIL_SYSTEM.md` §0.7).
  `GET /hostel-admin/residents/:id` answers `emailNotWorking: true` for them, and leaves the key out otherwise.

## [No mail is lost at Resend's daily limit] — 2026-12-24

### Changed (Go and TS; owner, 2026-12-24)
- A mail Resend does not take for a reason of its own (limit reached, down, wrong key) goes through Brevo when
  `BREVO_API_KEY` is set, and otherwise waits in `heldmails` until `native-mail` can send it. Before, it was dropped.
  Security and urgent mail never waits, and has the last 50 of Brevo's free 300 a day for itself.
- `heldmails`: `hostelId` is no longer required (our own mail to a person has none), and `mail.ours` is new. No index changed.
- `native-mail` fails while mail waits for a limit, which alerts superadmin. That alert mail is now urgent.
- The live server sends from hostelpalika.com, from HostelPalika's own Resend account (`.env`, 2026-12-24).

### Fixed
- `deploy.sh` by hand (a rollback, a restart for a new `.env`): it stopped at the image pull, which needs CI's registry
  login, although the image was on the server. A restart on the same version also removed the image kept for a rollback.

## [Online payment only, and the PIN on every change to a bill] — 2026-12-24

### Changed (Go and TS; owner, 2026-12-24)
- While a hostel's Fonepay is on, it is paid online or in cash and no other way. Pay instructions and the public pay
  methods list only the gateway, with `instructions: null`. 409 `PAY_ONLINE_ONLY` for a resident's payment proof and for
  a desk payment whose `method` is not `CASH`. Switching Fonepay off brings the manual ways back.
- `POST /hostel-admin/finance/invoices/:id/amend`, `/void`, `/restore` and `/restore-fine` need `pin`, the app lock PIN of
  whoever asks. The last two no longer take the owner's `password`; `PASSWORD_INCORRECT` and `PASSWORD_NOT_SET` are gone.
- `/amend` also takes a bill with money on it (joining charges paid in part). It is changed where it stands, with the same
  id and reference, never below what is paid (422 `AMOUNT_OUT_OF_BOUNDS`). A fully paid bill is refused (`INVOICE_ALREADY_PAID`).
- `GET /hostel-admin/finance/payment-gateways`: `coverUrl` on each `sharing.sources` entry and on `sharing.from`.

## [Native Branding: the record, its bills and the client's address] — 2026-12-23

Plan and state of every task: `docs/NATIVE_BRANDING.md`. With no brand nothing below changes.

### Added
- `nativebrands`, one row per client (`platform/nativebrand`): its look, dates and state. `GET /public/brand`
  (Go and TS). `/platform/native-brands/*` and `/hostel-admin/native-branding/bill*` (Go; the bill page also in TS).
- `NATIVE_SETUP` and `NATIVE` bills: they never block, renew or suspend the hostel's own plan, and paying one
  moves only the brand's dates.
- Those bills and their receipts are the owner's alone: for other staff `GET /hostel-admin/billing` leaves them out and
  their document is 404. Their payments are never in the plan's own `state`.
- While Native Branding shows, the add-on `public-page-branding` is not listed, and asking for it adds nothing.
- A client's own address. The request names it (`Host`, or `X-Brand-Host` from Caddy, the site or the standby
  switch) and `nativebrand.At(ctx)` is that client. There: only its hostel and branches may sign in (403
  `ACCOUNT_NOT_HERE`), an unknown address is 404 `BRAND_NOT_FOUND`, and cookies are for that exact name, except for a
  name under our own domain, which shares ours.
- `nativebrand.Site` / `Origin` / `Relink` (`links.go`): where a hostel's links open. Mail is written with our address
  and turned in `email.Sender`; a new link that is not in a mail must ask `Site` or `Origin` itself.
- Optional `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_HOSTNAMES_TOKEN`: adding and removing a client's address.
- Every mail says whose it is: `Message.HostelID`, or `Ours` when HostelPalika writes for itself
  (`TestEveryMailSaysWhose` fails for one that says neither). A client's mail leaves from its own domain
  (`Mail.Route`). While that domain does not work, security mail and `Urgent` go from ours and the rest waits in
  `heldmails` for up to 7 days. Job `native-mail` (Go only) checks the domains every hour. Optional `RESEND_DOMAINS_KEY`:
  a full-access Resend key, for adding a domain.
- A brand goes live only when its mail domain works (409 `MAIL_NOT_READY`).
- Moving between our address and a client's without a password: `POST /auth/move`, `/auth/arrive` and, for Google sign-in
  there, `/auth/move/google`. Codes are in `movecodes`, hashed, good once and for a minute. `GET /public/brand?link=` and
  `?mine=1` name the client of an old link, or of whoever asks.
- A session opened at a client's own name carries it (`at` in both tokens, `Tokens.Place`) and is refused anywhere else.
  `VerifyAccess` and `VerifyRefresh` take the request's context for it.

### Fixed in TS
- Google sign-in to an account whose address was never proven now removes a password set before (P11-7; Go had it).

## [Fonepay Dynamic QR beside Checkout by Fonepay] — 2026-12-23

### Added (Go and TS; findings FQ-1 and FQ-2 in `review_fixes_needed.md`)
- `PUT /hostel-admin/finance/payment-gateways`: optional `secretKey` (Fonepay only), the bank's shared secret for Dynamic
  QR. Not together with `secret` or `generateKey`. A pasted link or key file is a 422.
- Which product a hostel has is read off the stored key: an RSA key is Checkout by Fonepay, anything else is Dynamic QR and
  `publicKey` is null. No new stored field.
- Dynamic QR has no login call and no bank list (`banks: []`), so a resident's bank app cannot be opened from the checkout.
  Its check asks for a NPR 1 QR nobody sees. Only `success` for the same number settles; every other status keeps waiting.

## [Support page: filters and open portals] — 2026-12-23

### Added (findings SP-1 to SP-6 in `review_fixes_needed.md`)
- `GET /platform/hostels` (Go and TS): `stage=live` (approved or published, not suspended) and `stage=suspended`; `counts.live` and `counts.suspended`.
- `/platform/support-sessions` (Go only): `isMine` marks a session opened by the login that asks. Ending one ends that login's sessions on the hostel, not the same admin's on another device.

## [Whole-system audit: a running hostel moving in] — 2026-12-23

### Changed (Go and TS; findings MV-1 to MV-19 in `review_fixes_needed.md`)
- Rate limits: a signed-in caller is counted by account, not by address. Sign-in doors 20 per 15 minutes, public uploads
  40 a minute and 300 a day, Form QR 30, and at most 20 form bells an hour per hostel.
- A payment for a cancelled bill settles on the bill that replaced it, else as credit; the event keeps
  `rawPayload.cancelledInvoiceId`. A bill of Rs 0 is PAID.
- A rejected proof frees its screenshot for the same resident (`rawPayload.rejectedEvidenceHash` keeps it from others).
- 409 `GATEWAY_SHARED` also when a shared Fonepay is changed or removed by someone who does not run every branch using it.
- 409 `RESIDENT_CHANGED` when a resident's status moved between the read and the write.
- A second quick sign-up tap, or a second request for a branch of the same name and label, answers with the first draft (201).
- Stock screens read the slips since last month plus an opening added up once a day. Run `npm --prefix apps/web run db:indexes`
  once: new `StockEntry {groupHostelId, updatedAt}`.
- The billing cycle closes open bills of Rs 0.

## [Personal data key rotation] — 2026-12-22

### Added (Go and TS)
- `PERSONAL_DATA_ENCRYPTION_KEY_PREVIOUS`: still opens stored personal data and still matches its lookup
  hashes, never written with. Unset (normal), nothing changes.
- `ops rotate-personal-key [-apply]` (Go only): re-encrypts every value sealed under the previous key,
  wherever it is stored, and makes the lookup hashes again. Counts only without `-apply`, safe to repeat,
  never overwrites a row saved meanwhile (`RUNBOOK.md` §6).

## [Support sessions] — 2026-12-22

### Added (Go only; on the TS standby hostel portals stay closed to a superadmin)
- `/platform/support-sessions` (GET, POST, POST `/:id/end`) and `GET /hostel-admin/support-sessions`: with their own PIN a superadmin works inside one hostel's portal as its admin for an hour; the hostel's admins are notified, and every write is an audit row they can read.

## [One Fonepay for several branches] — 2026-12-22

### Added (Go and TS)
- `PUT /hostel-admin/finance/payment-gateways` takes `useFrom` (Fonepay only): the hostel id of another
  of the owner's branches whose own Fonepay is live. Owner only, with the PIN, and after Fonepay accepts
  the login. The terminal, key and login are copied, sealed again for this branch, in one transaction, and
  marked `gateways[].sharedFrom`. The private key is never shown.
- The source is the only place it is edited: every save there (on/off included) is copied to the branches
  using it, and removing it there removes it from them. A sharing branch can only stop (`DELETE`); any
  other save answers 409 `GATEWAY_SHARED`.
- The Fonepay row of the GET has `sharing`: `from`, `sources`, `usedBy`; other providers have null.

## [Resident edit history; hostel documents under the hostel's letterhead] — 2026-12-18

### Added (Go and TS)
- `GET /hostel-admin/residents/:id/history`: every staff edit of a resident and every change a
  resident makes to their own ID card (photo, scans, signature, card fields), old → new, sealed with
  the personal-data key in `residenthistories`. Old card files stay readable to that hostel's staff
  through the history row. Run `indexes` once for the new collection.
- `GET /hostel-admin/finance/invoices/:id/pdf` (viewPayments) and `GET /resident/finance/invoices/:id/pdf`:
  the bill — lines, what is left on earlier months, total due, pay-by day. Web Payments row and
  track sheet, and the app's collect sheet, have Download bill.

### Changed (Go)
- Receipt, bill, resident statement, hostel statement / overall PDFs and table reports (payments,
  residents, occupancy, complaints, inventory) print under the hostel's letterhead: name, address,
  phone, and with Custom Branding its logo and theme colour (`pdf.Letterhead`,
  `hostels.Admin.Letterhead`). HostelPalika appears only in the footer ("Issued by HostelPalika on
  behalf of …"). This reverses the earlier "no hostel logo on PDFs" rule (owner, 2026-12-18). The
  money receipt follows the hostel's paper receipt book (A5, receipt number 0042 large, ruled lines,
  bill total / paid now / still due, Cash / Online / Cheque, stamp, received-by). TS keeps the
  previous layout as the standby.
- New library: `github.com/go-text/typesetting` (HarfBuzz port) shapes Devanagari so a Nepali name
  prints correctly; Inter and Mukta fonts are embedded in `platform/pdf/fonts`. fpdf cannot shape
  Devanagari on its own.
- `pdf.Doc.RoundRect` draws its own path: fpdf's `RoundedRect` leaves a graphics state open, which
  tilted everything drawn after a rotated stamp.

## [A resident who signed up as an owner by mistake] — 2026-12-18

### Fixed (Go and TS)
- A resident took the owner's sign-up form, named the hostel they live in and became the owner of an
  empty copy of it; their only way out was a reviewed request to leave. Quick sign-up now refuses a
  name that repeats a listed hostel (`HOSTEL_NAME_LISTED`, 409): the same words, or one name starts
  the other with at least two words (`Wow Residency` / `Wow Residency-Thapathali Branch`), "branch"
  ignored (`hostels/quick.go`, `hostel-name-key.ts`). `confirmDifferent: true` lets a real owner of
  a different hostel through.
- `POST /hostel-admin/leave/undo-signup`: a main hostel still in `DRAFT` with nothing put into it
  (no other hostel or branch on the owner, no resident, room, staff, expense, plan payment or store
  order) is archived at once with no hold, any waiting leave request is cancelled and the account
  goes back to `PUBLIC`, so a resident invite can reach it. Anything else answers
  `SIGNUP_NOT_UNDOABLE` (409). `GET /hostel-admin/leave` carries `canUndoSignup`.

### Changed (Go and TS)
- The platform's leave email and `GET /platform/hostel-leaves/:id` carry the hostel's status
  ("Draft, not listed" / "Listed"), live residents and the day it joined; web and app reviews show them.
- Contract files `admin-setup/leave.json`, `platform-programs/leaves.json`, `public/quick-register.json`
  and the email vectors re-recorded from TS.

## [Joining charges in Payments, and a check-in day still to come] — 2026-12-13

### Fixed (Go and TS)
- A bill with no month (admission fee, deposit, old dues) was owed and nobody at the hostel could see
  it: `GET /hostel-admin/finance/invoices`, its `/periods` strip and the resident ledger skipped them.
  Each row and ledger now carries `oneOffs`. They count in the month they were raised, and in the
  current month for as long as they are unpaid; only what is left counts there, so no payment is
  counted twice (`finance/oneoff.go`, `finance/one-off.ts`).
- A resident registered for a later day went on the roll as `ACTIVE` at once. They are now `PENDING`
  ("To check in") until that day (`hostelresidents/arrivals.go`): the joining bill is owed and
  collectable from the start, and no rent is billed.

### Changed (Go and TS)
- Checking somebody in ahead of their date makes today their date and bills the first month from it.
  Moving the date voids unpaid rent and moves the joining bill's due day. Settled money is untouched.
- `billing-cycle` starts by checking in everyone whose day has come and answers `checkedIn`. A row
  staff changed on the day itself is left alone.
- Six contract files re-recorded from TS for `oneOffs`.

## [Online payment: found in seconds, told by permission, part payments] — 2026-12-13

### Fixed (Go and TS)
- A payment made in the bank app with our page closed was found only once the attempt expired.
  Go now runs `gateway-watch` with the scheduler (`Runner.Every`, no `cronruns` row): every open
  attempt is asked every 4 s for its first 4 min, then every 20 s. TS on Vercel has no such loop;
  there the page's polling and the 5-minute sweep still do it.
- A QR paid after its attempt closed waited for the weekly recon. `gateway-expiry-sweep` now asks
  again for 24 h, less often as the attempt ages, and counts it under `settled`.
- Switching a gateway off stopped a payment already made from being confirmed. Only starting one
  needs it on (`credentials(..., mustBeOn)`).
- Reopening checkout made a second live QR for the same bill. The open one is handed out again
  (same amount, at least 5 min left, made after the gateway was last switched on).
- A QR stayed on screen after the bill was paid another way. It now closes.
- Settling finishes even if the request that found the payment is dropped.

### Added (Go and TS)
- `POST /resident/finance/invoices/:id/checkout` takes an optional `amount`: a whole number of rupees,
  never more than is left (`AMOUNT_OUT_OF_BOUNDS`). `GET /resident/finance/checkout/:reference`
  answers `receiptId`.
- `NotifyOnlinePayment`: a `payments` change on the hostel's channel, then a notice to the owner, the
  admins, wardens with `viewPayments` and guardians with `canViewPayments`. The resident's own notice
  and receipt mail are unchanged.

## [Fonepay dynamic QR checkout, live per hostel] — 2026-12-11

Owner decision: hostels take rent online through their own Fonepay merchant (Checkout by Fonepay,
DYNAMIC_QR). eSewa and Khalti stay built but are hidden in the web and app UI until keys exist.

### Added (Go and TS)
- `gateway.Fonepay` / `fonepay.provider.ts`: signed login (RSA-SHA256 over the exact body),
  token cache keyed by a credentials digest, one retry after 401, `generate-intent-qr`,
  `banks/list` (deep links vetted: plain `scheme://path`, dangerous schemes dropped, `intent:` only
  for a valid package), `thirdPartyDynamicQrGetStatus`. No webhook: settles by status polling.
  `referenceLabel` = `HP` + 22 hex of sha256 of the reference, so Verify recomputes it.
- Sealed purposes `GATEWAY_USERNAME`, `GATEWAY_PASSWORD`; the private key is `GATEWAY_SECRET`,
  the terminal ID is `merchantCode`. Key must be RSA ≥ 2048; `generateKey` makes it server-side
  and stores only the public half in the clear (`publicKey`).
- Any change to a key, login or merchant code needs the lock PIN (`LOCK_PIN_REQUIRED`), is refused
  to temporary access (`TEMPORARY_ACCESS_FORBIDDEN`), and alerts every hostel admin (HIGH).
- `POST /api/v1/hostel-admin/finance/payment-gateways/test`: logs in to Fonepay, pays nothing.
- `PaymentIntent.qr {banks, payload}`; the checkout status returns it only while CREATED and unexpired.
- Sandbox env: `FONEPAY_SANDBOX_TERMINAL_ID/USERNAME/PASSWORD/PRIVATE_KEY` (all four or none).

## [Block an account; blocked accounts get no session] — 2026-11-09

- `PATCH/DELETE /api/v1/platform/users/:id/block` (superadmin, both servers): status SUSPENDED,
  `tokenVersion` bump, sessions deleted, `USER_BLOCKED`/`USER_UNBLOCKED` audit. Platform admins
  are refused (Admins' revoke owns them). Used by the web Users panel and the app's Users sheet.
- `issueSession` refuses SUSPENDED/ARCHIVED with 401 `USER_INACTIVE` on both servers, so a
  temporary login, activation or residency invite can no longer open a blocked account (P11-31).

## [Free plan: one rule, over-limit grace, read-only] — 2026-11-09

Owner decision: every hostel without a live paid plan is on Free, and Free's caps always hold.

### Changed (Go and TS)
- `planState` / `planState()`: live paid plan (period not over, or lifetime) → its caps; running
  trial → none; no plan and no trial (pre-trial hostels) → none; everything else → Free.
- A lapsed paid plan no longer schedules `PLAN_OVERDUE`; it falls to Free. The sweep clears
  `TRIAL_ENDED` and `PLAN_OVERDUE` blocks left from before. `PLAN_PAYMENT` (platform admin) stays.
- `Hostel.planLimit { overSince, readOnlyFrom }`: stamped when a Free hostel is over its caps,
  read-only after `plans.free.overLimitGraceDays` (default 7), cleared once back within them.
  Refreshed by the daily renewal sweep, by `GET /hostel-admin/billing/usage`, and by the gate.
- Gate: 423 `PLAN_OVER_LIMIT` on hostel-admin writes past the grace, except billing/KYC/settings
  (as after a trial) and what reduces usage (move-out, status, deleting a resident/warden/cook).
  Re-checked before refusing, so paying or a move-out lifts it on the next request.
- New route `GET /api/v1/hostel-admin/billing/usage`; contract case hand-checked (the TS recorder
  could not start beside a running `next dev`).

### UI
- Web + app: usage meters and a "which plan fits" chooser on Billing, an over-limit banner
  (web: every hostel-admin screen; app: Home + Billing), and one dialog/sheet for
  `PLAN_LIMIT_REACHED` / `PLAN_OVER_LIMIT` with Compare plans.

## [Free plan] — 2026-11-09

Owner decision: a free-forever tier, like ChatGPT/Claude. `plans.free` in the site config
(name, badge, copy, button, caps; default 10 residents / 1 warden / 1 cook), edited in
Website Config → Plans & Pricing and drawn as a full-width row under the paid cards (web + app).

### Changed (Go and TS)
- A trial that ends without a paid plan drops to the free caps (`capsFor` / `planForCaps`)
  instead of a `TRIAL_ENDED` suspension. KYC approval no longer writes one; the renewal
  sweep clears any left from before. `TRIAL_ENDED_KYC` (KYC not approved) is unchanged.
- Trial-ending email and bell say the hostel moves to Free.
- `testdata/vectors/*.ts` import paths fixed (platform-config defaults moved to `lib/`).

## [Pre-cut-over check — server side through Phase 11] — 2026-11-05

Every tracker tick re-checked against the code (`READINESS.md`, re-check section).

### Fixed
- CI: two contract recordings stale after P11-19, one clock-dependent dashboard series, 7 staticcheck findings (P11-24).
- P11-16 (security), P11-17 (latency), P11-18 (low) closed in Go and in TS where shared.
- P11-22 unescaped name in the Softmato "server is back" email (Go and TS); P11-23 three Go booking emails drawn unlike TS.

### Added
- `cmd/ops`: `recover-admin`, `rotate-finance-key`, `verify-finance-ledger`, `check-private-documents`, `sync-plan-services`, `check-softmato`; `cmd/dev`: `generate-vapid`, `mint-session`, `send-test-emails` (P11-25). `ops` ships in the image.
- Byte-for-byte goldens for all 95 email templates (`emails-all.ts`, `TestEveryTemplateMatchesTS`).
- Second Redis for cached bodies (`redis-cache`, `REDIS_CACHE_URL`), `REDIS_PASSWORD` on both.
- Spare-cluster test runs: `CONTRACT_MONGO_URI`, `ALLOW_DEV_ATLAS_HOST`; `copy-live-db.ps1 -TargetEnv`.

### Docs
- `PARITY.md` §2–§8 and §10 ticked from code (279 rows); §9 (web pages) and §11 (cut-over) stay open.

## [Phase 9 — done] — 2026-11-04

### Added
- Every job in `PARITY.md` §5 runs in-process: `router/jobs.go` registers all 19 on the route instances (`jobHosts`), with their TS deadlines and success messages; heavy jobs share one slot. `cmd/api` builds the runner, ensures the `cronruns` indexes, closes stale runs at boot, schedules when `SCHEDULER_ENABLED=true` and drains runs on shutdown.
- Payment reminders complete: the dunning ladder (`ledger/dunning.go`, `NextDunningAction` + `RunPaymentReminders`, one rent email per resident per run, escalation email per hostel), the admins' morning payment digest, and move-out reminders (`residentportal/leaving_reminders.go`). Emails `PaymentDueReminder`, `PaymentOverdue` (golden vectors with `UnpaidFees`).
- Automatic platform-push rows (PLAN_DUE, FEE_DUE, FREE_MONTH) wired to their senders; platform-push also sweeps bookings and retries Softmato tasks (BOOKING_PAYMENT, REFUND_FILING).
- Web: Cron tab under *System* (`/platform/system/cron`).
- Gate: `dev shadow-phase9` — zero drift on all 19 jobs (PHASES.md Phase 9).

### Fixed
- P9-1 (attendance retention purge skipped in hostels with no active residents) in Go and TS; P9-2..P9-4, Go only. P9-5 (TS notification emails dropped the template category) fixed in TS.

## [Phase 7 — done] — 2026-11-04

### Added
- Contract groups recorded from TS (`2bcde4d2`) and green on Go: `admin-finance` (claim queue, approve, reject, bulk-approve, reverse, cash, void, receipt PDF; fixture group 16), `admin-branches` (list, names, summary, details, a real branch request; group 17), `admin-notice-pushes` (seeded default, create now/later/daily, pause, resume, send, delete; group 18), `cron` (no-secret and wrong-secret refusals on all 19 doors, the bearer form, a real `purge-expired-otps` run, `platform-backup` 422, plus the Softmato webhook and QuestionCall doors), `store/cart.json` (cart clear and item removal) and `team/existing-write.json` (geocode refusals, existing-residents put, file, add, clear). With the 267 rows ticked earlier, every `PARITY.md` §6 row is ☑; the five `(non-v1)` routes stay in Next.js.
- App: superadmin shell `app/(platform)` (Home with the System tiles, Community, More), built from `PLATFORM_NAV`; SUPERADMIN lands there instead of the browse app (moderators keep browsing until they have native screens). Native `manage/system/logs`, `process`, `cron`, `active-users`, `analytics`, on `lib/platform-api.ts`. They read the Go-only routes, so they answer from cut-over on.
- PWA usage client through a web stand-in (`apps/mobile/web/usage-client.ts`), replacing a `Platform.OS` branch in `src/`.

### Fixed
- P7-44 (money): `appendEvent` deduped only through the unique index, so a database without it settled the same paper cash slip twice. Go and TS look the idempotency key up first; the index stays the race guard.
- P7-45, P7-46 (Go only): the cash answer's `receipt` shape and the receipt PDF's malformed-id 404.

### Left
- On-device check of the platform shell after the owner's OTA; the first real `pwa` row in `usageevents` once the PWA export is redeployed.

## [Phase 7 — progress] — 2026-11-03

### Added
- `platform/bookings/*` (`bookings/platform.go`): the queues with every count, one booking, cancel for the platform, pause and resume a hostel, screenshot review, transfers (list, mark sent, reveal), payout accounts (list with same-number twins, audited reveal, review; `hostels/payout_platform.go`), the booking terms through the email-confirmed setting change, and any booking paper for a superadmin (`serveDocument`, shared with the booker's route). Contract group `platform-bookings` (7 files), green; `team/register` and `team/members` recorded and green.
- Emails: `BookingPaymentRejected`, `BookingRefundSent`, `BookingPayoutSent`, `PayoutAccountReviewed`.
- System tabs (Go-only, `goOnlyAllowed`): `GET /platform/logs/health` (`obs.ReadHealth`: request rate, p95 from the histogram buckets, error rate, Mongo pool, cache hit rate, rate-limit refusals, since boot), `GET /platform/system/process`, `GET /platform/system/active-users` (DAU/WAU/MAU per Kathmandu day over `usageevents`). Web: `/platform/logs`, `/platform/system/process`, `/platform/system/active-users`, `/platform/analytics` under *System*.
- Fixed: P7-31 and P7-33 in Go and TS, P7-32 in Go (TS was right), P7-34 in Go and TS.

## [Phase 8 — done] — 2026-11-03

Started beside Phase 7 (owner's call); the two sessions split `billing` by file.

### Added
- `POST /integrations/questioncall/sso` and `/conversion` (package `questioncall`): shared secret header, constant-time compare, 503 when unset.
- `POST /webhooks/softmato` (`billing/webhook.go`): HMAC over the raw bytes, five-minute window, pinned to the SDK's `SHARED_VECTOR`; idempotent on the transaction number. Plan invoices settle through `billing.Settler.SettlePayment` (TS `settlePayment`: receipt number, Softmato receipt read, invoice status, team commission, lifetime, renewal plan switch, plan period, publish, suspension lift, referral go-live, owner access hook, receipt email for money Softmato never saw, audit). Booking fees settle through `bookings.Signed.SettleFromSoftmato` / `MarkPaid`; team prepayments through `Settler.MarkTeamPrepaymentPaid`.
- Hostel referral go-live rewards (`hostelreferrals.Service.GoLive`, TS `settleHostelReferrals`).
- Softmato client: `GetReceipt`, invoice `status` and `payments`. Email: `SubscriptionReceipt`, `BookingPaymentVerified`, `BookingRequest`.
- Verified: unit tests on the webhook signature (SDK vector) and money parsing; an integration test against local Mongo (settles once on a duplicate delivery, suspension lifted, SYSTEM audit, prepayment and unknown-number branches); `TestRoutesMatchWeb`, `TestAnonymousIsRefused`.
- Fixed: P8-1 in Go and TS; P8-2..P8-4 in Go (`review_fixes_needed.md`).

### Added (late 2026-11-03)
- Gateway stack (`modules/gateway`): eSewa/Khalti adapters, intents, `POST /resident/finance/invoices/:id/checkout`, `GET /resident/finance/checkout/:reference`, `POST /webhooks/:provider`.
- `bookings/:id/checkout|payment|return` (`bookings/checkout.go`); booking creation raises the Softmato invoice straight away instead of the placeholder retry task.
- `hostel-registration/*` (5) and `team/hostels/:id/checkout` (`hostels/registration_billing.go`); `billing.Settler.ReadReturnState` and `Reconcile` (TS `readReturnState`, `reconcileInvoiceFromSoftmato`).
- `POST /public/plan-checkout` (`billing/plancheckout.go`): email + Hostel ID → OTP (resumes inside the resend cooldown) or signed pay link → one-hour token → invoice/months/resume/pay/claim. `billing/renewal.go`: `RaiseRenewalInvoice` with defer/reshape, `ChangeOpenInvoiceMonths`, `InvoiceMonthsLocked`, `PlanAfterPayment`; the portal's renew button now goes through it.
- `team/prepayments` (4, `billing/prepayment.go` + `hostels/team_prepayments.go`); `IssueSubscriptionInvoice` / `IssueSetupFeeInvoice` take a prepaid document; the team registration publishes on a paid online prepayment (claim before writing, release on failure).
- Contract group `billing-online` (71 cases) with its fixture.
- Fixed in Go and TS: P8-5 (eSewa callbacks never resolved), P8-6 (a died-midway gateway verify never settled), P8-7 (booking screenshot left in review with no row). Also fixed: the account and admin `hostel-leave` handlers had no background runner, so records were never rebuilt.

### Closed
- Gateway jobs in Go (`gateway/jobs.go`): `RunGatewayHealth` (verdict, profile health fields, admin in-app + `email.GatewayUnhealthy`, 24 h renotify) and `RunSettlementRecon` (14-day recheck of closed attempts, succeeded ↔ event checks). `ExpireStale` was already there. Reconciliation run rows through the new `modules/recon.WithRun`. Phase 9 schedules them and adds their `/cron/*` doors.
- Gate: `dev shadow-phase8` on a live-data copy — zero drift (PHASES.md Phase 8).
- P8-8 fixed in Go and TS: plan settlement checks the invoice before claiming the payment; Go writes the money rows in one transaction (closes R28).
- `payment-gateways` / `payment-profile` ticked: already covered by `admin-reports/finance-gateways.json`.

## [Phase 6 — done] — 2026-11-03

### Closed
- Resident identity: `/users/resident-identity` (profile, sharing, QR, email and phone checks, photo, signature), `/users/:userId/avatar`, the first-card email (`email.IDCardIssued`, `idcard.Render`). Contract group `account-identity`.
- RES-16: intake and the existing-residents add make the ID card from the admission form (or a draft the editor opens).
- R31: `account/saved-hostels`; referral-code preview `coverUrl`.
- Fixed in Go and TS: FIN-9 (a month discount is its own CREDIT line, backfill base is rent only), FIN-13 (assign and settle in one transaction; `InTx` joins an open one), PLAN-1 (partial unique index on an in-review claim).
- TS fixes owed by the bug rule: FIN-2, FIN-3, FIN-4, FIN-5, FIN-5b, FIN-7, FIN-12, PERF-1, R28 billing run (`lib/transaction.ts`, `transactionAsyncLocalStorage`).
- Contract cases whose figures follow the clock (stock projections, plan days left, bare days) are masked; `**dates` now covers `YYYY-MM-DD`.

### Owner step
- `npm --prefix apps/web run db:indexes` on production, for PLAN-1's index. It refuses to build if one invoice already has two claims `IN_REVIEW`.

## [Phase 6 — in progress] — 2026-11-02

### Added
- Finance statements: import (eSewa, Khalti, bank; CSV, `.xlsx` and legacy `.xls`), the matching ladder and scoring, reconciliation buckets, approve-matched, assign orphan, ask resident. A small BIFF8 reader (`finance/xlsread.go`) reads `.xls`, because `extrame/xls` could not open the eSewa app's own export.
- Reports: account statement PDF and all-branches PDF (cover table, then each branch's pages).
- Fixed in Go and TS: a failed row no longer ends a statement import (FIN-11). All Phase 6 findings so far are in `review_fixes_needed.md`.

- Residents: roll, record, contacts, photo, guardians, forms and Form QR, leave, move-in/out, write-off, activation codes, status change (links or returns the login, bills the move-in month), intake `POST /residents` (duplicate and live-residency checks, plan limit, room claim, held booking check-in, referral link, admission and first-month invoices, account link, registration notices and mail, pay methods), bookings admin (6), resident-scan (2), resident-lookup (1). Contract groups `admin-residents-roll` and `admin-residents-intake`.
- Fixed in Go and TS: RES-14, RES-15, BKG-1.

- Existing-residents list (list, save, clear, Excel/CSV file, template, add all, add one), join link and join requests (link, list, add, send back). Contract group `admin-residents-existing`. `TestRoutesMatchWeb` now reads `export const { GET } = x.y` re-exports, which hid 17 TS routes.

### Still to do in Phase 6
- RES-16 (the ID card made from the form at intake), the field-team copies of the existing-residents routes (with the team group); then the review, run separately.

## [Review of Phases 0–5] — 2026-11-01

### Decided by the owner
- `MISSION.md` holds the binding brief. A TS bug is fixed in Go and in TS, never copied (`RULES.md` §2). Routes match the web exactly. Logs, categories and levels are visible in the superadmin portal (Phase 7). `RULES.md`, `PHASES.md` and `README.md` changed to match.
- Phases: new Phase 10 (production grade, measured), cut-over is now Phase 11.
- All repo work is Claude's, with full permission, including the CI push. Outside work: Claude does what it can reach, and the owner mostly helps or does the rest (`MISSION.md` addition 4).

### Fixed (`review_fixes_needed.md`)
- Bodies capped, every request has a deadline, background work bounded with a deadline, no bare goroutines in fan-out, DB faults no longer sign people out, limiter has an IP-wide budget, garbage token is a 401, client mistakes are 4xx, guardian PATCH keeps the keys it was not sent, security headers on, sponsor impressions count every sponsor.
- `TestRoutesMatchWeb` and `TestAnonymousIsRefused` guard paths and auth for every route to come.

### New dependency
- `prometheus/client_golang`: `MISSION.md` §11 needs latency distributions, pool use and Go runtime metrics, and writing histograms and the exposition format by hand would be more code to maintain than this one library. Served on `METRICS_ADDR`, never published.

## [Phase 5] — 2026-11-01

### Gate
- Resident, guardian and cook surfaces replay green against TS recordings on Go only, `go test -race -tags=sonic ./...` clean.
- Gateway checkout for residents moved to Phase 8 with the booking checkout routes. Until then a resident on Go pays by QR and sends proof.

### Added / Changed
- Signed-in bookings: create, list, detail, cancel, quote, documents. Email attachments in the sender. Rows written by cancel and create diffed against TS field by field; that diff caught money landing as `NumberLong` where JS writes int32.
- `platform/idcard`: ID card PNGs with embedded Inter as outlines plus a GPOS pair-kerning reader, because `x/image` reads only the legacy `kern` table and lines wrapped at a different word without it.
- New TS-generated goldens: `testdata/vectors/bookings.ts`, `testdata/vectors/idcards.ts`; booking templates added to `emails.ts`.

### Parity
- Baseline moved: `8e965ad8` → `6281d03d`.
- `bs.FormatDate` now prints `Baisakh 15, 2083 BS`, following the uncommitted change in `packages/shared/src/calendar/bs.ts`. Other uncommitted TS backend files are not yet reviewed against Go: the baseline diff will show them once they are committed.
- TS bugs kept as spec, to fix in TS first: batched notification `createdAt` is stripped by Mongoose; `GET /resident/finance/receipts/x/pdf` answers 500 on a malformed id; `PATCH /resident/guardians/:id` writes false for omitted permissions.

---

## [Unreleased]

### 2026-11-01 — Phase 4 code: cookie domain, one API setting, CORS

Phase 3 gate re-checked with Mongo + Redis up. `COOKIE_DOMAIN` (TS + Go), `NEXT_PUBLIC_API_URL`
through `apps/web/src/lib/api-url.ts`, flagged `/api/v1` rewrite, `httpx.CORS`. Everything is off
until its env value is set, so behaviour today is unchanged. Open: `COOKIE_DOMAIN` on Vercel + deploy.

### 2026-10-29 — Host is Kathmandu; clients switch at cut-over

- API + Redis (one compose) on a Kathmandu VPS, not Mumbai. Web stays on Vercel
  `bom1`, Atlas in Mumbai — both are cross-border hops, so reads are
  Redis-first and public/static data is warmed into Redis at boot (`s:*`).
- Web + app stay on TS at `hostelpalika.com` until Go is production-grade, then
  switch to `api.hostelpalika.com` in one step. Caddy `BACKEND=ts` is the
  rollback lever only; Phase 4 no longer points clients at the API host early.
- Atlas stays in Mumbai (no managed database from Nepal VPS providers). Jobs:
  cursor batches, streamed uploads, one shared slot for heavy jobs (§8).

### 2026-10-29 — Redis decision changed

- Go uses its own in-compose Redis in production from day one; Upstash is off
  the Go request path (latency). No cross-server cache sync: the
  two servers never serve live traffic together (ARCHITECTURE.md §11).
  ARCHITECTURE.md §5, ENVIRONMENT.md, PHASES.md updated.

## [Phase 2] — 2026-10-29

### Gate
- Every Phase 2 library is held to output the TS code itself produced:
  `node_modules/.bin/jiti server/testdata/vectors/generate.ts` writes
  `testdata/vectors/*.json`, `testdata/golden/pdf/*` and the generated tables
  (`bs/table.go`, `plans/defaults.json`, `realtime/topics.json`, `pdf/kerning.json`).
- BS calendar + night window: 1,914 instants, 276 periods identical; a
  one-constant mutation fails 143 checks.
- Crypto: TS-sealed personal-data and finance envelopes open in Go; rotation,
  scope binding and the blind index match. Sealed archives open both ways
  (`HP_WRITE_VECTORS=1` writes a Go archive the generator opens in TS).
- Pusher auth + signed batch query byte-identical to the `pusher` npm package.
- Spreadsheets read cell-for-cell like SheetJS, including the real eSewa
  `.xls`/`.xlsx` and Khalti exports in the repo.
- PDF out: a page drawn through `pdf.Cursor` is glyph-identical (character,
  font, size, position ±0.05pt) to `layout.ts` + pdf-lib; a 0.5pt layout
  change fails it.
- Images: WebP variants pixel-close to sharp (mean diff ≤4/255) with identical
  sizes; integrity stats and evidence-hash pixels identical on opaque images.
- `GIN_MODE=release go test -race -tags=sonic ./...` green.

### Added / Changed
- `platform/{bs,money,plans,crypto,storage,realtime,push,qr,export,sheets,pdf,pdfin,images}`.
- `platform/email`: topic opt-out (`Notify`/`NotifyBatch`), unsubscribe line +
  RFC 8058 headers, batch sends. The "one routine email a day" rule is job
  cadence in TS, so it travels with the Phase 9 jobs.
- `push.Hooks`: the preference filter and both routing tables are supplied by
  the notifications module when it is ported.
- `httpx.EncodeURIComponent` is the one JS-compatible encoder.
- `.xls` via shakinm/xlsReader (extrame/xls crashed on plain BIFF8); a CFB root
  entry named other than "Root Entry" (SheetJS writes "R") is normalised first.
- QR: matrices can differ from npm `qrcode` (segmenting/mask); tests require
  that every code scans back to its text and is pixel-identical where the
  matrices agree.
- Raster ID cards moved to a Phase 5 item (owned by no phase before).

### Parity
- routes ☑ this phase: 0 (total 20/512) — Phase 2 is libraries only
- baseline unchanged: `41b0ef10`

## [Phase 0] — 2026-10-29

### Gate
- `docker compose -f deploy/compose.yaml -f deploy/compose.local.yaml up -d --build`
  → mongo, redis, api, caddy all healthy; `https://localhost/api/v1/health` 200
  through Caddy; `stop api` → "stopped cleanly", exit 0, < 1 s.
- Harness recorded `/api/v1/health` (GET + wrong method) from live TS at
  `541e46cf` and replays green; `go test -race ./...` green.

### Added / Changed
- Toolchain: Go 1.27.0; MSYS2 UCRT64 gcc 16.2 + libvips 8.18.7 (CGO on);
  MongoDB Database Tools; k6.
- Deps: gin 1.12, sonic 1.15.5 (JIT covers go < 1.28 — check before bumping Go),
  mongo-driver/v2 2.9.2. All from ARCHITECTURE.md §3.
- `internal/platform/config` (every env var, TS defaults, `??` vs `||` kept,
  boot errors on bad values, Atlas refused outside production), `httpx`
  (envelope + recover), `log`, `mongo` (Connect: min 5 / max 50 pool),
  `router` (health, bare 405 like Next), `contract` harness, `cmd/api`,
  `cmd/dev record`, `deploy/` (Dockerfile, compose, compose.local, Caddyfile,
  redis.conf, copy-live-db.ps1), `testdata/k6/baseline.js`.
- **No seeds** (user decision): `cmd/seed` removed; local data is a read-only
  copy of live Atlas (`deploy/copy-live-db.ps1` → `hostelpalika_dev`, 145
  collections). PARITY seed row closed as not ported.
- `compose.test.yaml` replaced by `compose.local.yaml`.
- k6 baseline vs TS production: TTFB median ≈ 85 ms on every route (network
  floor), p99 up to 1.3–2.9 s (cold starts); `testdata/k6/results/ts-prod-2026-10-29.json`.

### Parity
- routes ☑ this phase: 0 (health recorded, but `/health` is ticked in PARITY with Phase 3's public group)
- baseline not moved: still `7bf6c91b`; the change intake (`PARITY.md` §2) to HEAD has **not** been run yet

### 2026-10-28 — Docs set created

- `server/` created at the repo root and gitignored until parity.
- Docs: README, PRD, ARCHITECTURE, PHASES, PARITY, RULES, API, DATABASE,
  DESIGN, FOLDER_STRUCTURE, CODING_STANDARDS, ENVIRONMENT, TESTING, CHANGELOG.
  `MEMORY.md` waits for the first line of Go.
- Inventory baseline `7bf6c91b`: 512 route files, 146 models, 37 modules,
  19 scheduled jobs, 68 email templates, 56 web files importing server code.
- Decisions: Go + Gin; REST kept, GraphQL rejected (ARCHITECTURE.md §10); Redis
  in-compose (Upstash shared during the move); in-process scheduler with Redis
  locks; Pusher kept for now; Caddy strangler routing; contract tests recorded
  from the TS server instead of a hand-written OpenAPI spec.

---

## Template

```
## [Phase N] — YYYY-MM-DD

### Gate
- what was proven, and how

### Added / Changed
- …

### Parity
- routes ☑ this phase: n (total n/512)
- baseline moved: `old` → `new`
```
