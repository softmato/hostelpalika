# Native Branding — plan and tracker

A hostel rents HostelPalika under its own name: its own web address, its own app in its own store
account, and mail from its own domain. First client: Wow Residency (`wowresidency.com`).

**Part 1** is what we are building and why. **Part 2** is the task list to work from.

Status: plan written 2026-12-19. Phase A is done (2026-12-23), except A9, which is on hold. Next: B.

**A push to `main` is a release:** the API, the site on the VPS and the standby. The repository is private and GitHub's
free build time is limited, so commit on a branch, push finished batches, and ask the owner before `main`.

## How to work from this file

1. Read Part 1 once. For anything in `server/`, read `server/docs/MISSION.md` and
   `server/docs/RULES.md` first. For `apps/mobile/`, read the list in the root `CLAUDE.md`.
2. Take the first ☐ task whose "needs" are all ☑. Mark it ◐ with today's date before you start, so
   another session does not take it.
3. Do that one task. Run its "done when". Then mark it ☑ and add one line under it if the next
   session needs to know something.
4. If a task turns out wrong, fix the task here first, then the code.
5. Steps marked **Owner** need the owner's hands (accounts, secrets, payments, pressing Release).
   Give the exact step once, mark the task ◐, and take the next one.
6. Commit only this work's files. Other sessions leave unfinished files in the tree.

Checks, from the repository root: `npm run web:typecheck`, `web:lint`, `web:test`,
`mobile:typecheck`, `mobile:test`; in `server/`: `go vet ./...` and `go test -p 2 ./...`.

---

# Part 1 — The design

## 1. Rules that never bend

1. **Our own app and site are the default and are never affected.** With no brand on the request or
   the build, every path runs exactly as it does today.
2. **One HostelPalika.** One code base, one server, one database. A brand is a record plus a folder,
   never a copy of the software.
3. **The switch is ours.** Branding shows only while our server says so. Store accounts and DNS
   belong to the client, so we never rely on them for control.
4. **A brand can only take access away.** It narrows what is shown and who may sign in. It never
   grants anything, so faking a brand gains nothing.
5. **Our credit stays:** "Powered by Softmato" on the splash, HostelPalika in the login footer, on
   About/Help, and in the PDF footer line.
6. **Free or low cost first.** §9 has the cost of every part.

## 2. The packages

- **Custom Branding** — as sold today (the owner dropped the new name "Inside Custom Branding" on 2026-12-24). Name, logo and one of six themes
  inside HostelPalika. Its slug stays `public-page-branding`, so nothing stored or billed changes.
- **Native Branding** — new and standalone, on top of any plan, Free included. It includes
  everything in Custom Branding, plus the client's exact brand colour.

A hostel puts its own package together. The web portal at its own address is in every one; the rest are parts it adds
(owner, 2026-12-24). Everything together costs what the one package cost before.

| Part (NPR) | Setup, once | Monthly | Half-yearly | Yearly |
|---|---|---|---|---|
| Web portal, always | 10,000 | 4,000 | 22,000 | 40,000 |
| `webApp`: iPhone app | 5,000 | 1,500 | 8,250 | 15,000 |
| `android`: Android app | 15,000 | 3,500 | 19,250 | 35,000 |
| `mail`: mail from their own domain (from ours is free) | 5,000 | 1,000 | 5,500 | 10,000 |
| Server, database, file storage, backup, security, updates, always | Free | Free | Free | Free |
| **Everything** | **35,000** | **10,000** | **55,000** | **1,00,000** |

The free row is `NATIVE_INCLUDED` (owner, 2026-12-24: free for now, bigger ones later). It is shown, not chosen, and is not in
the agreement. A bigger one that is sold, such as a server of their own, becomes a part with a price.

These are defaults in superadmin (Plans → Native Branding), and **the owner has not yet agreed the split**. `plans.native`
keeps the four totals of everything together and, in `parts`, how much of them each part is; the portal is the rest. The sum
is `nativePackagePrice` in `packages/shared/src/plans/native-brand.ts` and `NativeList.Package` in Go's `plans.go`, both held
by `testdata/vectors/native-brand.json`. Setup is paid half to start, and half after the owner has tested it (§4).

The package and price agreed with a client are saved on that client (`nativebrands.parts`, `.price`), so a later change of the
list never moves a running agreement. **No `parts` on a client means it was sold before packages: it has everything.** Changing
a client's package asks for a new signature, like a price does. One package covers all of a hostel's branches.

A part added **before going live** is in the first period, which is billed on the day it goes live. A part added **after going live** works at once and is charged from the next period. A price that
goes down gives nothing back. Open bills are made again at the new price; one that is half paid, or that a payment is on its
way for, keeps the old price until that is over, and the morning job then makes it again.

The list is saved only when the web portal itself has a price for every period.

What a package does not have, it does not show: without `webApp` the address has no web app and no Get the app for iPhone;
without `android` no store link; without `mail` everything leaves from our address with their name and logo on it.

**Android has the store app or the browser, never the web app** (owner, 2026-12-25), as on our own site. So a client without `android`,
or whose app is not in the store yet, has its portal in the browser there. `webApp` is the iPhone, and the portal in its own window on a computer.

**The address is a choice of two** (owner, 2026-12-25): a name on their own domain (`portal.himal.com`), or one of
ours (`himal.hostelpalika.com`). Ours costs a little (`plans.native.ours`: no setup, NPR 99 a month, 549 for six months, 999 a year), and needs no DNS record of theirs, no certificate and no Cloudflare card, because one `*` record in
our own Cloudflare opens every such name, and a name that is on no client's record is refused. The choice is part of
the package they send. Names that sound like us (`mail`, `admin`, `login`) are kept back in `address.go`.

**The owner types their own names in the package** (owner, 2026-12-25): the address under ours, and the Android app's ID. Our part
is fixed (`.hostelpalika.com`, `com.softmato.`) and they type the rest; `GET /public/native-names/:name` says at once whether it is
free. Superadmin sees both on the request and can still change the app's ID until pressing **Accept**. After that it never changes.

## 3. How the data is organised

The hostel and its plan stay as they are. Native Branding sits on top and can be removed without
touching either.

| Data | Where | Changes |
|---|---|---|
| Hostel, rooms, residents, money | as today | none |
| Plan (Free, Go, Pro, Max) | `hostelsubscriptions` | none |
| Custom Branding | `hostelsettings.branding` | none |
| **Native Branding** | **`nativebrands`**, one per main hostel | new |
| Its bills | `subscriptioninvoices`, kinds `NATIVE_SETUP` and `NATIVE` | two new kinds |
| Who changed what | `auditlogs` | new actions |

`nativebrands` holds: `hostelId` (main hostel, unique), `slug` (unique), `stage`, `parts` (§2), `price`, `period`
(`start`, `end`, `cycle`), `offAt` / `offReason` (our manual switch), `brand` (name, short name, logo,
icon, colour, support email and phone), `web` (`host`, unique, and its DNS status), `mail` (`domain`,
Resend id, records, status), `android` (package, store link, live version, status), `ios`,
`agreement` (file, signed date), `testers`, `checklist`.

## 4. From the request to live, then start, end and grace

**Before it is live** (owner, 2026-12-25). Each step tells the owner by mail and in the bell, and their portal shows where they are,
what to do now, every update we wrote, and every bill and receipt.

| Step | Who | What happens |
|---|---|---|
| Package sent | Owner | From the portal, with names, logo, icon and colour. The page can also be filled in from the package file. They go back to the portal, see what they sent, and get a mail that we got it |
| **Look and approve** | Superadmin | Their look on our real screens, their message, and the amounts: the setup, **what of it is paid first** (half is filled in; `setupFirst`), and the period. The owner is asked to sign and pay that |
| Agreement, then the first payment | Owner | The bill can be paid only after signing. Paid: superadmin is told, and the work starts. With nothing to pay first, it starts when they sign |
| The work | Superadmin | Website first, then the app: `NATIVE_PHASES` in `native-guide.ts`. The owner sees each part tick itself (`work`) |
| Updates | Superadmin | A line about the work, sent whenever there is something to say |
| **Ready to test** | Superadmin | 3 days to test start (`TestDays`). The owner is a tester already and adds others by email or phone |
| **Approve**, or **Something is wrong** | Owner | A problem stops the days until superadmin presses Ready to test again |
| The rest of the setup | Owner | Billed on approval, or when the days are over. The work waits until it is paid, however long that takes |
| Open to everybody, free | Superadmin, if the client wants it | Paid and approved, but the app still waits for Google: everybody in the hostel may use the portal already (`openAt`, state `OPEN`). No period runs and nothing is billed. Until then they use HostelPalika's own app and portal |
| Live | Superadmin presses **Go live** | Never by itself (owner, 2026-12-26). Signed, paid, and everything in the package works: the address, the mail, and the app on Google Play |
| First period | Owner | Billed on the go-live day, with 7 days to pay (`PayDays`). Those days are part of the period |

The first payment can be changed in superadmin until it is paid; the open bill is made again by itself.

**What is paid, and when** (owner, 2026-12-26: "that should be too clear both side"). One list, `nativeDues`, shown to the owner on the
website and to superadmin on both; the owner's app says no prices, because of Google Play:

1. The first part of the setup: after they sign, before our work starts.
2. The rest of the setup: after they tried it and approved it, or when the days to test are over. It does not wait for Google.
3. The monthly, half-yearly or yearly price: from the day superadmin presses Go live, not before. 7 days to pay the first one.

**The way to their own portal** is offered on app and web to people of that hostel only (`PortalOffer`): once when it opens, again when
its app is on Google Play, and always in the More menu (app) and the account menu (web).

**A change after it is built** (owner, 2026-12-26; `nativebranding/change.go`). Parts, name, logo, icon, colour or address: a client asks
from the same package page, and it costs a fee, because we build it again.

1. The owner asks. Nothing changes yet.
2. Superadmin sees what is different and types a price: once, and for the next periods. The list difference is filled in; a new look has
   no list price, so superadmin types it.
3. The owner says yes or no. A price sent again in the meantime has to be answered again.
4. After a yes they pay the one-time part, and sign again when the parts or the period prices change. Paid: a live client's new look goes on
   and the work starts. Nobody is ever billed for a change they did not agree to.

Free, and theirs to change at any time: the support email and phone. While we still set up (before Ready to test), the look is free too.

**A new part, such as SMS.** Add it to `NativeParts` and `NativePartNames` (`platform/plans/plans.go`) and to `NATIVE_PARTS` and
`NATIVE_PART_NAMES` (`native-brand.ts`), with its price in the list. The morning job then tells every live client once, by mail and in the
bell, and their portal lists it under "You can add". Nobody has it until they buy it (`toldParts`, `NativeFirst`).

The rules are in `platform/nativebrand/state.go` and `store.go`, the messages in `nativebranding/news.go`, and
`TestFlowFromRequestToLive` walks the whole way. Superadmin can still put a client live without any of it: one free month.

The state is worked out from the dates each time it is asked for. No job has to run on time.

| State | When | What people see |
|---|---|---|
| Setting up | Agreement signed, not live | Nothing public |
| Preview | Being tested | Branding for the listed testers only |
| **Live** | Start to end | Everything branded |
| **Grace** | 3 days after the end | Still branded. Only the owner sees the warning |
| **Off** | After grace, or our manual switch | HostelPalika's look everywhere. Nothing is lost |
| Ended | 30 days after Off | The client's app only says "We have moved". We unpublish it |

**Paying**
- Before the end: the new period starts when the old one ends. No days are lost.
- In grace: the new period still starts at the old end, so grace days are part of it.
- After Off: the new period starts on the day of payment. Branding returns without a build.
- After Ended: the same, but the store listing goes through review again.

Example, monthly, ending 15 Magh: grace is 16, 17 and 18 Magh, and Off starts on 19 Magh. Paid on
17 Magh, it runs to 15 Falgun. Paid on 25 Magh, it runs from 25 Magh to 24 Falgun.

The first period starts on the go-live day. Not paid within its 7 days, the branding is Off, and paying later starts the period on
that day. The owner is told 7, 3 and 1 days before the end, then
daily in grace. The hostel's own plan keeps its own dates and rules.

**What Off does.** Web: the client's address sends people to hostelpalika.com. App: the name, colour
and logo change to HostelPalika the next time it opens, and it offers our app. Mail: goes out as
HostelPalika. The icon and name already on people's phones cannot be changed from here.

## 5. Hosting: the site moves to our VPS

**Why.** The repository has to be private before we sign an agreement that says the code is ours.
Vercel's free plan is for non-commercial use only, and HostelPalika is a paid product. So the free
plan does not fit us with a public repository either.

| | Our VPS | Vercel Pro |
|---|---|---|
| Cost | Nothing more; already paid | USD 20 a month |
| Private repository | Yes | Yes |
| Client addresses | Cloudflare makes the certificate (100 free) | Added through Vercel's API |
| Real visitor IP | Cloudflare's header | Needs a secret header |
| If the VPS stops | The standby takes over, see below | Site stays, API stops |

**Decision: the VPS.** Measured 2026-12-19: 2 CPU, 3 GB of 4 GB memory free, 45 GB disk free, load
under 0.4.

**If the VPS stops**, a standby copy takes over by itself (owner, 2026-12-19):

- **The standby** is the same site, on Vercel, where it already runs. It holds the TS
  copy of the API, and it uses the same database (Atlas) and files (R2). So nobody loses data, and
  people stay signed in.
- **hostelpalika.com keeps working.** Cloudflare checks the VPS every minute. After two failed checks in
  a row it sends visitors to the standby, and after several good ones it sends them back. People do not
  type a new address.
- **The installed app needs no change.** When `api.hostelpalika.com` fails it already tries
  `hostelpalika.com`, which is then the standby.
- **`hostelpalika.softmato.com`** is our second address. It opens the standby while the VPS is down, and it is
  what we give people if `hostelpalika.com` itself has a problem. On a normal day it sends people to
  hostelpalika.com, so search engines see one site.
- **Client addresses are covered too**, because they pass through the same Cloudflare switch.

*Where the standby runs:* Vercel (owner, 2026-12-22; Google Cloud Run was the first choice, but that
billing account is closed and cannot be reopened). It is the company's project
`softmato/hostel-management-software-web`, not the owner's personal one: that account was at 3h 56m of its
4h monthly CPU on 2026-12-22, shared with softmato.com and QuestionCall. The free plan is for
non-commercial use only and has paused two of our teams, so it may be paused when we need it; Pro at
USD 20 a month removes that. The owner's choice, open.

*What the standby cannot do:* scheduled jobs (reminders, renewals) wait for the VPS, and the few pages
that exist only in Go (superadmin System tabs) do not open.

**Shape.** Cloudflare (free) in front of hostelpalika.com, then Caddy on the VPS, then the site or the
API. GitHub builds the site as an image and the VPS only pulls it, the same way the API works now.

## 6. The client's web address

- The client adds one record where their domain is managed: `portal` → CNAME →
  `clients.hostelpalika.com`. That name is ours in Cloudflare and leads to the VPS, so moving servers
  later is one change by us, and the standby covers clients as well. Wow's DNS is at `phillips.mysecurecloudserver.com`.
- We add each client address in Cloudflare (Cloudflare for SaaS), which makes its certificate. An
  address we have not added is refused, so nobody else can point a domain at us.
- `portal.wowresidency.com/api/...` goes straight to our API. **Client domains are never added to
  CORS**, so every other site stays blocked as today.
- Session cookies are for that exact address only, never for `.wowresidency.com`. Otherwise the
  client's public website would receive our sessions.

### What a person sees there
Opening the address shows **the hostel's own login page**, with their logo, name and colour. After
login each person lands in their own portal and works as they do today:

| Signs in | Gets |
|---|---|
| Hostel owner / admin | The full hostel admin portal, all branches |
| Warden | Warden's portal |
| Cook | Kitchen portal |
| Resident | Resident portal |
| Guardian | Guardian portal |

Links that arrive by mail or QR also work there: password reset, invites, joining, paying, checking a
receipt. HostelPalika's own pages (hostel directory, pricing, blog, our superadmin, team, creators)
do not exist on that address and go to login. Someone from another hostel sees "This account is not
with Wow Residency". Search engines are told not to list it.

### Getting the app from their portal
A **Get the app** page and menu item, in the hostel's name:
- **Android:** their Play Store app, when their package has one. Without one, the portal in the browser.
- **iPhone:** their iPhone app, with the Add to Home Screen steps, when their package has it. Owner, 2026-12-25: never call it a "web app" to
  a client, it sounds like a website in Safari. Say iPhone app, and that it goes on from their own address, not the App Store.
- **Desktop:** installs the portal in its own window from Chrome or Edge.

## 7. Mail

Every mail of a live client is in its name, with its logo and colour, and replies go to its support email. Its name also stands
where "HostelPalika" would in the subject and the text; only the "Sent by HostelPalika" line at the bottom, links and addresses keep
ours. Mail from us to the hostel, such as its bill, stays ours. Only the address differs:

| Package | It comes from | Records |
|---|---|---|
| Without `mail` | `Wow Residency Billing <billing@hostelpalika.com>` | None |
| With `mail` | `Wow Residency Billing <billing@wowresidency.com>`, or `billing@mail.wowresidency.com` | Resend gives them to copy |

The words before the @ (`info`, `alert`, `billing`, `security`, `support`, `noreply`) are the same for every client. Resend's records
sit on `send.` and `resend._domainkey.` below the chosen name, so the client's own mailboxes and website are not touched on either.
Resend itself recommends the name with `mail.`: if one of our mails is ever marked as spam, their own mail does not suffer. If their
domain already has a `send.` name, use `mail.` too. A client with that part cannot go live until Resend says the domain is verified.

A new domain that has never worked holds nothing: until Resend verifies it, mail goes from our address, in their name.

If their mail domain stops working, only login codes and password resets go out from our address, still in their name, so nobody
is locked out. Everything else waits, for a week from its first day, and superadmin and the owner are told once a day. The same
when Resend's list says "verified" and it still refuses the mail.

The hourly `native-mail` job also asks their web address, as the Check button does. After two times in a row without an answer
(`web.failingSince`, then `web.status` = `BROKEN`) links in mail open on hostelpalika.com, and superadmin and the owner are told
once a day. When it answers again, the links are theirs again by themselves.

## 8. The apps

A client is one folder: `apps/mobile/brands/<slug>/` with `brand.json`, icon, adaptive icon, splash
logo and notification icon. No secrets go in it.

**The Release button.** GitHub can run our build steps on its own machines. We add one button there.
The owner presses it and picks "update" (screens and fixes, reaches phones directly) or "new build"
(goes to the stores). It then does HostelPalika and every live client at the same time. If one
client's job fails, the others still finish. A client's update is looked at before it goes out: without
the client's address in the bundle nothing is published. The repository is public, so a built file on the
run's page is locked with a password (`docs/MOBILE_RELEASE.md` §8.4).

**Both apps on one phone.** The hostel's own app rings for its messages, and ours stays quiet. An urgent
message rings both, because an app that was removed can look alive for a while. When notifications are
turned off in one app, it tells the server at its next open and the other one takes over. Browsers always
ring: two computers can look the same.

**A new address.** The server says the address that works in every state of the brand, so the client's app
follows it there also while the brand is off or in Preview.

**Version check.** Superadmin lists each client with the version its app is on beside ours, for
example "Wow Residency: 0.1.4, HostelPalika: 0.1.5, one behind". That shows at a glance whose update
did not go out.

**Never touching our app**
- Our build ignores all of this unless a brand is named.
- A check stops the release if branding work changed our app's update fingerprint. If that moved, our
  installed apps would stop getting updates.
- Names fixed in the native code are changed only in the client's temporary build copy.
- Client apps have one Expo project apart from ours. Each has its own Firebase project, upload key and store account.

**Store rules.** White labelling is allowed. Google recommends one developer account per client with
us keeping admin access, which is what we do. Each app needs its own description, icon and
screenshots. Apple wants the client to submit the app itself. Approval is always the store's decision.

## 9. What it costs us

| Part | Cost |
|---|---|
| VPS, Cloudflare, Firebase | Nothing more |
| Client addresses in Cloudflare | 100 free, then USD 0.10 each a month |
| Standby on Vercel | Nothing on the free plan (against its terms for a business), USD 20 a month on Pro |
| The Cloudflare switch | Free up to 100,000 requests a day, used only during an outage |
| GitHub, private | 2,000 build minutes a month free, then USD 0.006 a minute. We used about 940 in the last month, before site and app builds |
| Expo, separate project for clients | Free up to 1,000 monthly users, then USD 19 a month |
| Resend | Free plan has 3 domains, Pro has 10 |
| Google Play account | USD 25 once, paid by the client |

Private builds also run on smaller machines (2 CPU, not 4), so each one takes longer.

## 10. Hostels already on HostelPalika

Nothing is copied or moved, so nothing can be lost. It is the same hostel, the same accounts,
passwords, PINs, bills and history, seen at a new address. Only people have to move:

- **Web:** a signed-in person sees "Wow Residency has its own portal" and one press signs them in
  there. It uses a one-time code, so no password is typed.
- **App:** the HostelPalika app offers the hostel's own app. The HostelPalika app keeps working for
  them for as long as they like.
- **Old links and printed QR codes** keep working and open the new address.
- **Both apps on one phone:** one notification, not two.
- **Going back (Off)** is the same road in reverse.

## 10b. Decided before building (owner, 2026-12-23)

- **Demo Residency's address is on our own domain:** `demo-residency.hostelpalika.com`. Our wildcard already covers it,
  so it needs no Cloudflare card. Such a name also receives hostelpalika.com's own login cookies, which a client's own
  domain never does, so D1 and D3 are proved once more on a name outside hostelpalika.com before the first real client.
- **Demo Residency may be created in the live database**, through our normal screens only, hidden from the public list.
- **No team commission** on Native Branding. The team is dismissed.
- **Web first, then Android, iPhone last.** The owner has an iPhone for testing. Ask each time before touching the
  owner's Android phone.
- **Client apps:** Expo project under `softmatotechnology`, built on GitHub; app IDs are `com.softmato.<client>`.
- **Load test:** on our own VPS, late at night, only opening pages, stopping by itself.
- **Browser:** the built-in browser may check the local copy and Demo Residency.
- **Mail for Demo Residency** goes from our own domain, `mail.demo-residency.hostelpalika.com`, not an outside one.
- **Wow's DNS records** are added by their own developer; the owner talks to them. Send the exact records once D1 and E1
  can show them.
- **Defaults:** setup is two bills of NPR 17,500, no VAT line. A suspended hostel is suspended on its own address too.
  Leaving HostelPalika ends Native Branding: an unpaid setup bill is owed, an unpaid renewal is dropped. A person in two
  hostels can sign in at either address. The agreement is in English and Nepali.

---

# Part 2 — Tasks

## A. Safe ground: backup, private repository, site on the VPS

- ☑ **A1. Make the backup work.** *Needs: nothing.* The owner set both R2 keys again on 2026-12-20, and
  the run that day was the first green one after 53 failures. *Done when:* the drill has passed once.
  *2026-12-22:* passed on the archive of 14:19 UTC, into a throwaway in-memory MongoDB 8 on the owner's PC: 151
  collections, all counts match, 549 indexes, and all 300 sealed personal records opened. Reported to the status row.
- ☑ **A2. Replace the personal data key.** *Needs: nothing to build; A1 before the live run.* The
  `PERSONAL_DATA_ENCRYPTION_KEY` in our root `.env` is in the public git history (a test file once used
  it). It protects residents' identity details and payout accounts. It opens nothing without our
  database, and no database password was found in the history. Changing the key alone would make every
  stored profile unreadable, so:
  - Accept the old key beside the new one while changing over, as `FINANCE_MASTER_KEY_PREVIOUS` already
    does, in Go and TS.
  - An `ops` command that re-encrypts every stored value and recomputes the lookup hashes
    (`personalLookupHash`). It counts first, changes only on a second flag, and is safe to run twice.
    Start from every user of `personal-data-crypto.ts` and of Go's `crypto.NewPersonal`.
  - **Owner:** make the new key, put it in `.env`, the VPS and Vercel, and run the command.

  *Done when:* every stored value opens with the new key alone and the old key is gone from every server. One offline
  copy stays beside the backup key: monthly backups live 400 days and the older ones open with nothing else.
  *2026-12-22:* code written with tests (Go + TS), `ops rotate-personal-key`, steps in `server/docs/RUNBOOK.md` §6.
  *2026-12-23:* done live. 311 rows changed, 0 left, 0 unreadable; the whole database was read once more with the new key
  alone. The old key is off the VPS, both Vercel projects and the owner's PC. Both keys are in the owner's offline
  folder: the old one only opens backups made before 2026-12-23 10:20.
  *Already checked on 2026-12-19:* gitleaks over the history found 89 matches, all in test files, test
  recordings or password alphabets. Of the 26 longer secrets in the root `.env`, only this one appears.
  Not scanned: `marketing/`, `graphify-out/` and `ui_inspiration_folder/`, and whether the VPS uses the
  same key.
- ☑ **A3. The site as an image.**  *Needs: nothing.* `output: "standalone"` in
  `apps/web/next.config.ts` behind a build variable, so Vercel builds stay the same until A8.
  `apps/web/Dockerfile`, with the phone web app built in by `scripts/build-pwa.mjs`. Keep the native
  parts in `lib/output-tracing.ts` (sharp, canvas, fonts). *Done when:* the image runs locally against
  the live API, and the home page, a hostel page, login, a resized photo, `/og` and `/app` all work.
  *2026-12-22:* written (`apps/web/Dockerfile`, `scripts/serve.mjs`, `scripts/smoke-image.sh`). Built on GitHub from
  the branch `site-on-vps` (the owner's PC has too little memory). The smoke test opened the home page, a hostels-by-place
  page, login, `/app`, a resized logo, `/og`, the sitemap and the portal redirect against the live API; 211 MB
  of memory in use, 724 MB image. On the VPS the same day, at `next.hostelpalika.com`: a
  hostel's own page and its photos too. The owner signed in there with Google.
- ☑ **A4. Build and roll out.** *Needs: A3.* `.github/workflows/web.yml` (check, build, push, roll
  out), skipping the same paths as `scripts/vercel-ignore.sh`. A `web` service in
  `server/deploy/compose.yaml` with a 1 GB limit and a health check. `deploy.sh` takes the service
  name instead of a second script. *Done when:* a roll-out drops no request and an old version can be
  brought back.
  *2026-12-22:* the first roll-out put `5e1a5e44` on the VPS. It also took the API down for 75 s: the origin
  certificate covers `*.hostelpalika.com`, so Caddy served it for the API too. Fixed (`tls force_automate`), and
  `deploy.sh` now tests the API after every Caddyfile change and puts the old file back if it fails. Then an
  update to `8ddc7e09` and a rollback to `5e1a5e44`: 344 page checks, none failed. `WEB_DEPLOY_ENABLED` stays `false`
  until A7; until this branch is on `main`, an API roll-out from `main` would remove the website from the VPS.
- ☑ **A5. Caddy and Cloudflare.** *Needs: A4.* Caddy serves hostelpalika.com and redirects `www`.
  Cloudflare proxy on, with a Cloudflare origin certificate, so the switch has no gap. Caddy trusts
  the visitor IP header only from Cloudflare's addresses. Go's calls to `/api/revalidate` reach the
  new site. *Done when:* it all works on a test name such as `next.hostelpalika.com`, hidden from
  search engines, with Google sign-in working there.
  *2026-12-22:* Caddy rules written and tried locally with a stand-in site. Go also tells every address in
  `REVALIDATE_EXTRA_URLS`. Origin certificate (to 2041) and the `next` record are
  in; every page tested there. The owner's Google sign-in
  works there. In Cloudflare the managed robots.txt (it
  blocked Applebot and the AI search bots) and Email Address Obfuscation (it rewrote our HTML) are off, checked.
  Both copies of the site answer Go's `/api/revalidate` call with 200 and refuse a wrong key (401).
- ☑ **A6. Rebuild the VPS.** *Needs: A5.* An encrypted copy of the VPS `.env` and deploy files next to
  the database backup. Steps in `server/docs/RUNBOOK.md` to rebuild on a new machine. *Done when:* the
  steps have been followed once on a throwaway machine.
  *2026-12-22, done:* rebuilt from the encrypted copy alone on a temporary Ubuntu 24.04 on the owner's PC; every page
  and the API answered; machine deleted. Two faults found and fixed: `vps-setup.sh` stopped halfway on a server
  without LVM, and the runbook moved DNS after the roll-out, which needs it before.
- ☑ **A6b. The standby.** *Needs: A4.* The site on Vercel stays and becomes the standby. Behind our
  switch it reads the visitor's real address, serves photos itself, and uses its own `/api/v1` when Go
  is down. **Owner:** import `.env.vercel.softmato` (56 names, on the owner's PC only) into the Softmato
  project, and choose Free or Pro. *Done when:*
  login, a payment, an upload and an app sign-in work on it with the Go server stopped in a test set-up.
  *2026-12-22:* written (`lib/client-ip.ts`, the photo redirect in `next.config.ts`). Cloud Run parts removed.
  The Softmato project builds and answers.
  *Tested 2026-12-22* with the released image behind the real `pass()` of the switch, a fixture database, no Go and
  TLS on our own name: pages, web sign-in and renewal, the admin portal, app sign-in and renewal, a direct and a form
  upload, a photo, a payment proof, cash (sent twice, saved once), and login limits per visitor all pass. **Found:**
  with Go down, a public page being rebuilt answered 500, because the breaker's probe is an uncached `fetch` inside a
  stored page. Fixed in `lib/server-api.ts` with a test; old build 3 of 4 pages failed, fixed build none. The
  fix is on `main` (`e1067ae3`), on the Softmato project and on the VPS.
  **Vercel's challenge, settled 2026-12-22** through the deployed switch on `hostelpalika.softmato.com`: a busy visitor
  (4 asks a second) was challenged after 10 s, a second visitor at the same time got 22 of 22. Vercel counts by the
  `cf-connecting-ip` the switch forwards, on the Free plan; Pro is not needed for this.
- ☑ **A6c. The automatic switch.** *Needs: A5, A6b.* One small Cloudflare Worker in `server/deploy/`. Every
  minute it checks the site and API on the VPS. Down twice in a row: it turns on its own route for our
  addresses and the clients', which passes requests to the standby, and messages the owner. Healthy
  again several times in a row: it turns the route off and says so. It also answers
  `hostelpalika.softmato.com` as in §5. Its Cloudflare token may change only these routes. (Owner, 2026-12-22: `hostelpalika.com.np` was never registered; `hostelpalika.softmato.com`, already on our
  Cloudflare, takes its place.) *Done when:* with the VPS stopped on
  purpose, the site, a signed-in session and the installed app come back by themselves, and go back to
  the VPS afterwards, with no write lost or saved twice.
  *2026-12-22:* Worker written in `server/deploy/switch/`, 8 tests pass. **Deployed with `SWITCH` off**, checking every
  minute; `hostelpalika.softmato.com` leads to the main site and opened the standby in a test. All
  secrets set. **Rehearsed on `next` only, 2026-12-22, nothing taken down:** a failing check moved it to the standby in
  under a minute, a healthy one brought it back in under a minute; 19 health asks, all 200; the routes were gone
  afterwards. A new route needs up to about 40 s to reach every Cloudflare server, so for that long some requests still
  go to the dead VPS. **Real drill, 2026-12-23, 02:19 to 02:26**
  on hostelpalika.com with Caddy on the VPS stopped (site and API gone from outside): the standby answered after 96 s and
  every page asked opened there; 86 s after Caddy started again visitors were back on the VPS, the routes gone, no
  errors in the logs. `SWITCH` is on, also in `wrangler.jsonc` (commit that line, or a later deploy turns it off).
  The
  owner stayed signed in; Resend shows every alert mail delivered. One false alarm ("the Go API is down", 2026-12-22
  22:52, 43 s): the second API check had no pause before it; fixed in `switch.js`.
- ☑ **A7. Switch the site.** *Needs: A1, A5, A6, A6c.* **Owner:** say go. Change the Cloudflare record from
  Vercel to the VPS. Leave the personal Vercel project running with its domain until the VPS has proven itself; changing the
  record back is the way back. Then the owner removes the domain there and pauses it.
  *Done when:* login, payment, upload, push, sitemap and search engine files are checked on the live
  address and the error log is quiet.
  *2026-12-23, 02:12:* the owner pointed `hostelpalika.com` and `www` at 163.128.128.52, proxied. Before: two A records
  each, 216.198.79.1 and 216.198.79.65, DNS only; one of them per name is enough to go back. Checked live: pages, 3
  hostel pages, photos, scripts, `/app`, `www` and `http` redirects, sitemap, robots.txt, app links; the owner signed in,
  uploaded a photo and used the app. A Fonepay
  payment of NPR 1 at 02:30 gave its certified receipt. 65 phone
  notifications went out after the move, with no failure in the log.

- ☑ **A8. Make it private.** *Needs: A2, A7.* **Owner:** change the repository and both container
  images to private, and set a spending limit for Actions. Vercel's free plan does not read private
  repositories of a GitHub organization (checked 2026-12-22, <https://vercel.com/docs/git>), so **before**
  going private: a job in `web.yml` builds the site and uploads the result (`vercel pull`, `vercel build --prod`,
  `vercel deploy --prebuilt --prod`, <https://vercel.com/docs/git/external-pipelines>), and Vercel's own Git
  connection is turned off. Prove one such upload while the repository is still public. **Owner:** a Vercel token
  as a GitHub secret. Nothing has forked it, so no public copy
  stays on GitHub. *Done when:* the Go, web and backup workflows are all green on the private
  repository, and the VPS can pull both images.
  *Checked 2026-12-22:* the site image builds inside 7 GB and 2 CPUs, the size of machine a private repository gets
  (6 min 22 s, no cache).
  *2026-12-23:* the owner saved `VERCEL_TOKEN`. The `standby` job of `web.yml` uploads the site; tried first on a
  throwaway branch, then pages, the database, login and page refresh checked on the uploaded copy. `vercel pull` gives
  protected values as the text `[SENSITIVE]`, so the job empties that file and uses the public values of the Dockerfile.
  The type check and tests of `web.yml` and the Go tests with `-race` pass with 2 CPUs and 8 GB. GitHub Free includes
  USD 12 of Actions a month for private repositories, about 2,000 minutes at USD 0.006; without a payment method the runs
  stop when it is used up. A full release takes about 40 minutes of it, and the Go workflow ran 63 times in the
  last 30 days, so set a small spending limit. The personal Vercel project cannot build the private repository: it
  stays at its last version, so it is a way back only for a while.
  *Done 2026-12-23, 10:22.* Go server, Website and Database backup are green on the private repository, and the VPS pulled
  both images (they were private already). The first website run failed: on the smaller runner node allows itself 2 GB,
  too little for the type check; the job now says 4 GB. Vercel's own builds are off for the standby's project.
  **Owner, still open:** a card and a small spending limit for Actions, because the nightly backup stops with the rest.

- ☐ **A9. Leave Vercel.** *On hold: Vercel is the standby now (A6b). Only if another standby replaces it.* Remove the
  Vercel project and its files. Update `docs/ENVIRONMENT.md` and `server/docs/RUNBOOK.md`.

## B. The record and the switch

- ☑ **B1. Fingerprint check.** *Needs: nothing. Do this before any app change.* A script that computes
  our app's fingerprint with no brand set and compares it to the saved one. It runs in CI on changes
  to `apps/mobile` outside `src` (screens and `packages/shared` are not part of the number). *Done when:* changing `app.json` fails it and changing a
  screen does not.
  *2026-12-23:* `npm run mobile:fingerprint` and `app-fingerprint.yml`. Same number on Windows and on a clean Linux
  install. This app's `package.json` scripts, `eas.json`, `.gitignore`, plugins, native modules and icons all move it, so a
  client's versions of them go in the build's temporary copy only (H).
- ☑ **B2. Rename to Inside Custom Branding.** *Undone 2026-12-24 by the owner: it stays Custom Branding.* *Needs: nothing.* `plans.defaults.ts`,
  `server/internal/platform/plans/defaults.json`, `branding-panel.tsx`, the app's
  `manage/branding.tsx`, and the messages in `branding.go`. The superadmin's saved plan config holds
  the name too: rename it there. The slug does not change. *Done when:* no screen says "Custom
  Branding" alone, and old invoices still read correctly.
- ☑ **B3. The record.** *Needs: nothing.* `packages/db/src/models/NativeBrand.ts` and
  `server/internal/modules/nativebrand/`. Add it to the index catalogue
  (`server/internal/platform/indexes`), the hostel purge (`hostel-purge.service.ts` and
  `purge_job.go`) and the data export (`backup/export.go`, `tenant-export.ts`). *Done when:* the purge
  and index tests pass with it.
- ☑ **B4. The state.** *Needs: B3.* One function: record and time in, state out, following §4. In Go
  and in `packages/shared/src/plans/`, because the standby needs it too, with shared test vectors as
  `addonCases` has. *Done when:* a table test covers every row and every paying case in §4, including
  the first and last minute of grace in Nepal time.
- ☑ **B5. Reading the brand.** *Needs: B4.* `GET /api/v1/public/brand`, by address or by app id. Returns
  only public fields and the state. Cached, and cleared on every change. In Go and TS. *Done when:* an
  unknown address gets 404, a Preview brand is hidden from strangers, and Off shows within a minute.
- ☑ **B6. Native includes Inside.** *Needs: B4.* `ServiceUnlocked` answers yes for
  `public-page-branding` while a hostel is Live or in Grace. Exact colour: `hostelTheme` accepts a hex
  and works out its shades, refusing one that white text cannot be read on. *Done when:* headers, mail
  and PDFs show the brand for a Free hostel with Native Branding, and stop when Off.
- ☑ **B7. Superadmin page, first version.** *Needs: B3.* `/platform/native-branding`: the list, and one
  hostel's page with its record, dates, state and the Off/On switch with a reason. Add it to
  `portal-nav.ts` and to `route-access.ts` as superadmin only. The routes exist only in Go, so add
  them to `goOnlyAllowed` with the reason. *Done when:* a moderator is refused and every change is in
  the audit log.
  *2026-12-23:* `TestNativeBranding` on a local database, and walked in a browser. B2 waits for the owner to rename the
  service in the live Plans page after release.

## C. Billing

- ☑ **C1. Prices.** *Needs: B2.* Setup, monthly, half-yearly and yearly in superadmin's Plans config,
  with §2's defaults. *Done when:* changing them does not move an existing client.
  *2026-12-23:* a client's price is copied to its own row when it is made, so a later change is for new clients only.
- ☑ **C2. Two new bill kinds.** *Needs: B3, C1.* `NATIVE_SETUP` and `NATIVE` in
  `SubscriptionInvoice.ts` and Go. Do not build on `plans/addons.ts`: an add-on is a share of one
  yearly price on the plan's dates. Check every place that treats `ADDON` or `SETUP_FEE` specially
  (search `"ADDON"` in `server/internal` and `apps/web/src`), including referral rewards, team
  figures, hostel leave and the renewal sweep. *Done when:* an unpaid native bill never blocks,
  suspends or renews the hostel's own plan.
  *2026-12-23:* `billing/native.go` and `native-billing.service.ts`; bill pages recorded in `native-brand/pay.json`.
- ☑ **C3. Paying moves the dates.** *Needs: B4, C2.* Settling a `NATIVE` bill sets the period by §4's
  rules, using `bs.MonthsEnd`. Online payment and the QR-with-proof way both work. *Done when:* paying
  early, in grace, after Off and after Ended each give the right dates on both servers.
  *2026-12-23:* the owner pays them in Settings, under Native Branding, and on Plan billing, where the reminders lead (I1).
- ☑ **C4. Renewal and notices.** *Needs: C3.* The renewal bill is raised 7 days before the end, inside
  the existing renewal job. Bell, push and mail to the owner on §4's days. *Done when:* residents and
  staff never get one, and a repeated run sends nothing twice.

## D. The client's address

- ◐ **D1. Certificates for client addresses.** *Needs: A7, B5.* Cloudflare for SaaS on our zone. Go adds,
  checks and removes a client address through Cloudflare's API, with a token that can do only that.
  Caddy accepts these addresses only from Cloudflare, over an encrypted connection; settle how on the
  first test address. **Owner, before the first real client:** a payment card on the Cloudflare account; Cloudflare asks
  for one before it turns this on. Demo Residency does not need it (§10b). *Done when:* a known test address opens with
  https, an unknown one is refused, and the visitor's real IP reaches Go.
- ◐ **D2. Routing.** *Needs: D1.* On a client address, `/api/*` goes to Go and the rest to the site. If
  the VPS is down, the standby answers, as on hostelpalika.com. `lib/api-url.ts` and the phone web
  app's API address use the page's own address there. *Done when:* the browser makes no call to
  another address, and the CORS list has not changed.
  *2026-12-23:* tested with stand-ins in a real Caddy: a visitor who skips Cloudflare is cut off, a false `X-Brand-Host`
  is replaced, and the site answers when Go is down. The standby switch covers client names with `*/*`, and `!` in
  `ROUTES` keeps our other names out of it (`server/deploy/switch`). **Left:** both go live with a release and a deploy.
- ☑ **D3. Cookies.** *Needs: D2.* Go's `Cookies` and the site's `session-cookies.ts` leave out the
  domain when the request is for a client address. *Done when:* a test proves the cookie is for that
  exact address, and hostelpalika.com's cookies are byte for byte the same.
  *2026-12-23:* a client's name under our own domain (Demo Residency) shares hostelpalika.com's cookies, because the
  browser sends them there anyway; every other name gets its own. Tested in both languages.
- ☑ **D4. Which pages exist.** *Needs: D2.* In `proxy.ts`: the list in §6, everything else to login.
  Not listed by search engines. *Done when:* a test walks every route in `apps/web/src/app` and each
  one is either on the list or goes to login.
- ☑ **D5. Who may sign in.** *Needs: B5, D2.* Every way in (password, code, Google, refresh, invite,
  activation) checks that the account belongs to this hostel or one of its branches. *Done when:* an
  account of another hostel, a superadmin and an account with no hostel are all refused with the
  message in §6, and a resident who leaves the hostel loses access.
  *2026-12-23:* 23 cases recorded from TS and replayed on Go (`native-brand/address.json`).
- ☑ **D6. Their look.** *Needs: B6, D2.* Login, reset, unlock, invite, join, error and loading screens
  and the portal header show the client's name, logo and colour from the first paint, with our credit
  in the footer. *Done when:* no screen on the client address says HostelPalika outside the credit.
  *2026-12-23, decided:* the owner's pages about their dealings with us keep our name, because they are about us: Leave,
  the KYC agreement, Support access and plan billing. Walked as resident, guardian, warden, cook and owner on a client's
  address: nothing else says it.
- ◐ **D7. Uploads.** *Needs: D1.* Connecting an address adds it to the file storage list that
  `scripts/r2-cors.mjs` manages, and removing it takes it out. The bucket is shared with other company
  projects, so only our own rule is touched. *Done when:* a photo uploads from a test client address.
  **Left:** the photo itself, once Demo Residency has its address: the local copy has no file storage.
- ☑ **D8. Links.** *Needs: B5.* One function gives the right address for a hostel. Every link in mail,
  push, invites, QR codes, receipts and payment returns uses it in place of `OutboundURL()`,
  `AppURL()`, `outboundUrl` and `appUrl()`. *Done when:* a test client's links all open its address,
  and the contract suite passes with no recording changed.

## E. Mail

- ◐ **E1. Domain in Resend.** *Needs: B7.* Add, show the records, check and remove through Resend's API.
  *Done when:* superadmin can connect a test domain without opening Resend.
- ☑ **E2. Every mail knows its hostel.** *Needs: B5.* Fill `HostelID` on every `email.Message` in Go
  about one hostel. Login codes and password resets take it from the address or app they were asked
  from; today they send none. Same for the TS sender. *Done when:* a test fails if a new mail about a
  hostel leaves it out.
- ◐ **E3. Send as the client.** *Needs: E1, E2.* `Sender.Send` and the batch sender use the client's
  domain, name and reply address while Live or in Grace. *Done when:* each kind of mail is checked for
  a test client, and HostelPalika's mail has not changed.
- ◐ **E4. When their domain breaks.** *Needs: E3.* §7's rule, with an alert to superadmin and the owner.
  *Done when:* removing a test domain's record sends a login code from ours and holds a notice.
  *2026-12-23, E1 to E4:* tested against a stand-in for Resend, from adding a domain to losing it and getting it back
  (`mail_db_test.go`). Every security mail and SOS goes from ours meanwhile, not only codes. Waiting mail is dropped after
  7 days. **Left:** the same once on a real test domain, which needs the owner's full-access Resend key.

## F. Web app, desktop and Get the app

- ◐ **F1. Name, icon and splash by address.** *Needs: D2.* `lib/web-manifest.ts`, the icons and
  `apps/mobile/public/index.html` follow the address. The shared build stays one build. *Done when:*
  installed on an iPhone and a laptop from a test client address, both show the client's name and icon.
- ◐ **F2. The app screens follow the brand.** *Needs: B5.* A name and logo that come from the server's
  answer, kept on the phone for the next open. Only about 17 places in `apps/mobile/src` show our name.
  Our credit stays on About and Help. *Done when:* turning a test client Off changes the look at the
  next open with no build.
  *2026-12-23:* walked in the phone web app. **Left:** a client's phone build, which is H.
- ☑ **F3. Hide what is not theirs.** *Needs: F2.* No hostel directory, map, community, QuestionCall,
  supply store, referrals or hostel registration in a branded app or portal. *Done when:* every menu
  and deep link in a branded app has been walked for each of the five roles.
  *2026-12-23, decided:* a person's own bookings are hidden; the hostel's booking requests stay. The Offer Program, reviews
  and inquiries stay, without naming us as the giver. The Softmato payment page keeps its name, because only an owner
  paying us sees it.
  *Same day, all five roles walked:* every screen of theirs with no error and no blank page, our name only in the legal
  texts, the credit and the pages about HostelPalika itself; all our own pages typed by hand end on the client's home.
- ◐ **F4. Get the app.** *Needs: F1.* `/get-app`, `GetAppDialog` and a portal menu item use the client's
  links, for Android, iPhone and desktop as in §6. *Done when:* checked on a phone of each kind and a
  laptop.

## G. Moving people over

- ☑ **G1. One-time sign-in code.** *Needs: D5.* Signed in at one address, get a code for the other. It
  works once, for one minute, only between HostelPalika and the person's own hostel's address, and is
  stored hashed. The app-lock PIN is still asked. *Done when:* tests cover reuse, expiry, the wrong
  hostel and a suspended account. This one gets its own security review.
  *2026-12-23:* `POST /auth/move` and `/auth/arrive`; 40 cases (`native-brand/move.json`). The address they are going to
  keeps a secret and sends its hash, so a copied link, or one made by somebody else, signs nobody in. The code travels in
  the part of the address no server sees.
  *The review found one hole, closed the same day:* a client owns its name and can point it at a server of its own, and a
  session opened there was good at our address too, with that person's other hostels. Now a session made at a client's own
  name works at that name only (`at` in the token), and moves to ours only while the branding is over and the person has no
  other hostel. A name under our own domain is ours and is not tied. What stays: a client could show its own copy of a login
  page on its own name, as anyone can. K1 looks again.
- ◐ **G2. Google sign-in on client addresses.** *Needs: G1.* Google sign-in happens on hostelpalika.com
  and comes back with a G1 code, so no Google setup is needed per client on the web. Builds on
  `apps/mobile/web/google-redirect.ts`. *Done when:* it works on a laptop and on an installed iPhone
  web app.
  *2026-12-23:* Google's answer never leaves our address, because it would open any account: `/leave` there turns it into a
  code (`POST /auth/move/google`), tested with a stand-in for Google's keys. It needs `https://hostelpalika.com/app`, which
  Google already knows. **Left:** the real Google on a laptop and on the owner's iPhone, once Demo Residency is up.
- ◐ **G3. The offer to move.** *Needs: G1, F4.* For members of a Live hostel: a banner on our site and a
  sheet in our app, both easy to dismiss: "Your hostel has its own portal. Use it for a better experience." (owner,
  2026-12-23). A person in two hostels sees it for the one that has a portal and can still sign in at either. Old `/join`, `/pay` and invite links open the new address.
  *Done when:* an existing test hostel with residents, bills and history is switched Live and every
  number is the same before and after.
  *2026-12-23:* 497 answers of the owner's and a resident's portal compared before and after: only the look and the join
  links changed. Open brings the account that pressed it. A link to our site finds its hostel (`GET /public/brand?link=`),
  except an activation link: its code is eight letters, and we do not say which exist, so it opens on our site as before.
  **Left:** the sheet in our phone app, at the next app release.
- ◐ **G4. Going back.** *Needs: G1.* Off sends a signed-in person to hostelpalika.com still signed in.
  *Done when:* Live, Off, Live again loses nothing and asks nobody for a password.
  *2026-12-23:* walked on the website and the phone web app. A person with another hostel too signs in once at ours (G1).
  **Left:** a client's phone app after Off, which is H.

## H. Android app and the Release button

- ☑ **H1. The brand folder.** *Needs: B1.* `BRAND=<slug>` makes `app.config.js` use
  `apps/mobile/brands/<slug>/`: name, package, scheme, icons, splash, links, Firebase file, Expo
  project and channel. Unset, it returns exactly today's config. *Done when:* B1's check passes and
  `expo config` for a test brand shows none of our names.
  *2026-12-23:* `apps/mobile/brands/index.js`; every name in `app.json` is replaced at once, so a new setting cannot be
  forgotten. First brand: `demoresidency`. Every brand folder is checked by `brands/brands.test.ts`. The app talks to its
  client's own address (`EXPO_PUBLIC_API_URL`), where Caddy says whose it is; `X-Brand-Host` from outside is replaced (D2).
- ◐ **H2. Names in native code.** *Needs: H1.* A script for the temporary build copy only. It changes
  `hostelpalika://` in `NightPromptNotifier.kt` and `ReceiptSaveService.kt`, the two "Sign in to
  HostelPalika" messages in `ReceiptCore.kt`, and the download folder name. It fails if a text it
  expects is missing. *Done when:* a notification tap in the test app opens the test app with both
  apps installed.
  *2026-12-23:* `node scripts/brand-copy.mjs <slug> <new folder>` makes the copy, with its `eas.json` (a channel per client)
  and `.env`. The download folder already follows the app's name. **Left:** the notification tap, on a phone with both apps.
- ◐ **H3. Accounts for client apps.** *Needs: H1.* **Owner:** one Expo project for all clients under the
  company account, and one Google service account for uploads. Per client: a Firebase project, an upload
  key kept only in GitHub's secrets and one offline copy, and a Google sign-in key. *Done when:* the
  steps are written as a checklist in `docs/MOBILE_RELEASE.md`.
  *2026-12-23:* section 8 there. **Left:** the owner's clicks.
- ◐ **H4. Notifications.** *Needs: H3.* A device row saves which app it came from. `push.go` sends each
  Expo project's messages in their own batch, because Expo refuses a mix. With both apps on a phone,
  only the hostel's own app gets that hostel's message. Same in TS. *Done when:* tested on one phone
  with both apps.
  *2026-12-23:* a phone row keeps its app's id; each Expo project's messages go in their own batch with their own token
  (`EXPO_CLIENTS_ACCESS_TOKEN`), and a hostel's message goes to its own app when the phone has it. **Left:** one phone with both apps.
- ◐ **H5. App links.** *Needs: D1, H1.* `assetlinks.json` is answered by address, so each client address
  names only its own app. Ours stays the same file. *Done when:* a mailed link opens the client's app.
  *2026-12-23:* the certificates are on the client's row (superadmin's App panel). A client's slug is one word now, because an
  app id cannot hold a hyphen: Demo Residency is `demoresidency`. **Left:** the mailed link, on a phone.
- ◐ **H6. The Release button.** *Needs: H2, H3, A8.* `.github/workflows/release-app.yml`, started only
  by hand. Choices: update or new build, and all or one. Our job and each client's job run side by
  side and do not stop each other. Our job runs the same commands as `docs/MOBILE_RELEASE.md`.
  Building uses `eas build --local`. *Done when:* one press updates our test channel and a test
  client, and breaking the client's job on purpose leaves ours green. Only then does our real channel
  move to the button.
  *2026-12-23:* written, and its plan and key steps run here (`scripts/release-plan.mjs`, `brand-key.mjs`). A client's
  Firebase file is a secret that must never be replaced once its app is out: the file is part of the update number.
  **Left:** the owner's secrets and card, then a first run.
- ☑ **H7. Version list.** *Needs: H6, B7.* Each release job tells the server what went out. Superadmin
  shows it as in §8. *Done when:* a failed client job shows as behind.
  *2026-12-23:* `POST /cron/app-release`, `nativebranding/releases.go`; a failed or missed release reads "behind" in its test.

## I. The pages people use

- ☑ **I1. Hostel admin: Native Branding tab.** *Needs: C3.* Beside Branding in `portal-settings.tsx`.
  **Not bought:** what it is, a live preview with their own name and logo, the price and Contact
  sales. **Bought:** state, start, end and days left; renew and pay; logo, icon, colour and support
  contact; the DNS and mail records to copy, each with a live status; app version and store link; the
  signed agreement. *Done when:* only the owner sees it, and a warden is refused by the server too.
  *2026-12-23:* `native-branding-panel.tsx` and `nativebranding/owner.go`; a warden, a partner admin and another hostel are
  refused in `TestNativeOwnerDesk`. While the brand shows, the old Branding form is hidden: it would change nothing.
- ◐ **I2. The same in the app.** *Needs: I1.* `apps/mobile/src/app/manage/`. Status and setup only, with
  no price and no pay button, because of Google's payment rules. *Done when:* checked on a phone beside
  the design references.
  *2026-12-23:* `manage/native-branding.tsx`, seen in the phone web app beside `docs/DESIGN.md`. **Left:** a real phone.
- ☑ **I3. Superadmin, complete.** *Needs: E1, H7.* §11's checklist, each step green by itself where it
  can be checked; the agreement; testers; Go live; leads. Also in the superadmin app. *Done when:* a
  new client can be taken from lead to Preview without touching code, except its icon files.
  *2026-12-23:* also `manage/platform/native-branding.tsx` in the app; a new client, its prices and its addresses are typed on
  the website. A price that changes after signing asks for a new signature.
  Go live waits for the address, the signed agreement, both payments and, when the package has it, the mail domain.
  *2026-12-24:* the package is chosen when a hostel is added and can be changed beside its prices. The steps, the mail and app
  panels and the Go live button follow it.
- ☑ **I4. The sales page.** *Needs: C1.* `/native-branding`, linked from pricing, the header, the footer and Custom
  Branding: type a name and add a logo to see the phone icon, splash, login page and address; how it
  works; what the client provides; what stays ours; price; what happens if they stop. Contact sales
  makes a lead in superadmin. *Done when:* a lead arrives, and the page is in the sitemap.
  *2026-12-23:* leads wait in the Feedback inbox as "Sales", with the phone number to call.
  *2026-12-24:* made again. The visitor builds a package and the price follows; the lead says the package, the period and the
  price of that day. The pictures are **our real screens** with a made-up hostel, in the name, logo and colour the visitor
  types. After a portal or app screen changes, take them again: `go run ./cmd/dev showcase`, then
  `node apps/web/scripts/native-shots.mjs` (its head says what must be running).
  *2026-12-25, the owner:* **no Contact sales any more.** A visitor whose hostel is not here yet downloads the package as a file
  (`nativePackageFile`: name, colour, address, parts, period; no price, no logo). The owner builds one in the portal, or uploads that
  file there, writes what they want and do not want, and sends it. `POST /hostel-admin/native-branding/request`, always for the
  **main hostel**, whichever branch they look at. One waits for each hostel; sent again, it takes its place. It is a "Sales" row in
  the Feedback inbox and a line under **Requests** on superadmin's Native Branding page, web and app: who to call, what they
  want, **Set up** (starts the client with that package, name and colour) and **Close**. We can still add any hostel ourselves.
  While we set a client up, what its owner sent last stays on its page (**The owner asked for**).
  *2026-12-25, the whole way from request to live:* see §4. Superadmin's own page for adding a hostel is the owner's page with a Go back
  button. Pictures are kept in our public storage, one per hostel and kind: replacing or removing one deletes the old file, and a
  daily limit stops somebody filling it.
- ◐ **I5. The agreement.** *Needs: B7.* Separate from the hostel agreement, reusing the signature screen
  and PDF in `agreement.go` and `agreement_pdf.go`. Its points are in §12. **Owner:** have a lawyer read
  it. *Done when:* a signed copy is stored in the private bucket.
  *2026-12-23:* `hostels/native_agreement.go`, signed with the same hand-drawn signature, with a Nepali reading copy; the test
  signs one into a stand-in bucket. Only the owner's own hand signs. **Left:** the lawyer.
- ◐ **I6. User guide.** *Needs: I1, F4.* A chapter for owners, and "Get your hostel's app" for residents.
  *2026-12-23:* both written in English and Nepali and pass the guide's own check. Guide text is never kept here (it lives in
  R2). *2026-12-24:* rewritten for packages, for a portal without an app, and for "All my hostels".
  **Left:** the owner's yes to put them on the live guide.

## J. Prove it with our own client

- ◐ **J1. "Demo Residency".** *Needs: A to I.* A made-up hostel at `demo-residency.hostelpalika.com` with mail from
  `mail.demo-residency.hostelpalika.com` (§10b), taken through §11 from lead to Live.
  *2026-12-23:* its brand folder is ready. Released 2026-12-24. **Left:** the owner's DNS and mail records.
- ◐ **J2. A whole life.** *Needs: J1.* Move its end date: Live, Grace, Off, paid, Live, Ended. Check web,
  iPhone, Android and desktop at each state, and that mail changes sender.
  *2026-12-23, on this computer:* Live, Grace, Off, paid, Live, Ended and switched off by hand. The login page, the phone web
  app and the installed name followed within half a minute each time, and our own address never changed. The sender in each
  state is in `TestMailDomain`. **Left:** the same on real phones with Demo Residency.
- ◐ **J3. Every role, every way in.** *Needs: J1.* All five roles on web, iPhone and Android: sign in,
  pay, upload, get a notification, sign out, reset a password.
  *2026-12-23, on this computer:* all five sign in on the web portal and the phone web app at a client's address. Found and
  fixed: our name showed in the side menu while a page woke up. Signing out, resets, codes and Google are in the
  recordings (`native-brand/*.json`). **Left:** paying, uploading and notifications, which need the live services and phones.
- ◐ **J4. Our own side is unchanged.** *Needs: J1.* Contract suite green with no recording changed; our
  app's fingerprint the same; hostelpalika.com's cookies, CORS, mail and app checked against before.
  *2026-12-23, on this computer, with that day's `main` merged in:* every recording replays the same on Go. Against `main`
  the older recordings differ only in the new prices. The app's fingerprint is
  the same, the CORS list is untouched, and the cookie tests kept every value. *2026-12-24, live:* the pages, `/get-app`, sign-in page, app and
  API answer as before. **Left:** the same look signed in.
- ☐ **J5. Load.** *Needs: A7.* The site and API together on the VPS under a busy evening's traffic, with
  memory and response times written here.

## K. Final review

- ◐ **K1. Our own pass.** *Needs: J.* Every ☑ above re-checked against its "done when" by a session that
  did not build it.
  *2026-12-24:* B to G by the session that built H to J: they hold, and G1's sign-in codes were read again line by line.
  F3, H7, I1, I3 and I4 by a reviewer that built nothing. Found, fixed and tested:
  1. A warden or a partner admin saw Native Branding's bills and receipts on Plan billing. Now only the owner does.
  2. Its payments counted as the plan's own, so the plan's reminder could say "we are checking your payment".
  3. An owner could sign prices other than the ones read. The signature now carries the text that was on the screen.
  4. New screens of ours from `main` opened in a client's app. A test now walks the folder: each screen is on one side.
  5. The first store build, sent to Google by hand, read as failed for good.
  6. A new price hid the copy signed before. It stays, and older ones are kept in `pastAgreements`.
  7. Going live did not ask for a working address or a signed agreement. A free start still needs no agreement.
  8. An address of ours ending like a file (`/ref/a.b`) was drawn on a client's address.
  9. A client was still offered Custom Branding, which Native Branding includes. Not sold beside it now, and
     neither server bills it. The web's printed recovery kit also named us at a client's address.

  **Left:** once more after J, on the live address, with phases A and J.
- ◐ **K2. The deep review.** *Needs: K1.* **Owner:** type `/code-review ultra`. Claude cannot start it.
  Point it at tenant access, sign-in codes, cookies, billing dates and the release workflow.
  *2026-12-24:* the branch is too large for it (27,780 lines, the limit is 8,000), and the owner asked for the review here
  instead. Every changed code file of the server, the website and the app was read twice, by the session that built H to J.
  *2026-12-24, second time:* four reviewers that built none of it read it all again: sign-in and addresses, money, mail,
  client apps. 27 findings, in K3. Not needed any more: `/code-review ultra`.
- ◐ **K3. Fix and repeat.** *Needs: K2.* Findings go in a list here, each fixed with a test. Run J2 to J4
  again afterwards.
  *2026-12-24:* found by K2 and fixed in Go and TypeScript:
  1. In Preview on a client's own domain, testers saw no brand: the site did not say where their session was from.
  2. "Go live, one month free" from an old page skipped a period the owner had just paid. Refused now.
  3. After a price change the open bill kept the old amount. It is made again now, unless money is on its way for it.
  4. Waiting mail went round in a loop when the domain broke again while it was being sent.
  5. A waiting mail was lost when the job's time ran out in the middle of it.
  6. Links used a new address before it worked. They stay on ours until it answers (`Row.Opens`).
  7. A changed address stopped the client's installed app for good. It moves over by itself now, once the new one answers;
     a tap on a mailed link and the parts in Kotlin and Swift still need a new build, and superadmin is told so.
  8. On a client's address the website's copy of the API did not take over when Caddy itself said 503.
  9. Google Drive's sign-in did not come back to a client's app. A brand's `scheme` is its folder's name now.
  10. A bare `.com.np` domain was accepted as a portal address and as a mail domain.
  11. A slow answer from Resend could bring back a mail domain that had just been changed.
  12. Two words ran together in the Offer Program text, in our own app too.

  *2026-12-24, from the four reviewers.* Sign-in and addresses:
  1. A page on the client's own website could write as whoever was signed in at the portal. A write from another site
     gets 403 on a client's address now.
  2. A session tied to a client's address could make a login that was not tied, or set a new person's password. Refused
     for somebody who also has another hostel.
  3. A password reset asked at a client's address went out with a link there, for people with another hostel too. Theirs
     opens on ours.
  4. A visitor could name a client's address on our own site, and a wrong answer for one of our files could be kept by
     Cloudflare for everybody. Caddy takes that header away.
  5. The bell on a client's address showed the person's other hostels. So did every route that asks only "is this
     hostel yours": plan, branches, backup, leaving. One check in `ResolveOwned` now.
  6. With the brand list never read, Go treated a client's address as ours. 503 now.

  Money:
  7. A part added after the first period was paid was never charged for that period. The difference is billed before
     go-live; after it, the next period has the new price (§2).
  8. A bill that could not be made again when the price changed kept the old price for good. It is tried again when they
     are switched on, when a proof is refused, and every morning.
  9. The price list could be saved with a free web portal.
  10. Unticking a part and ticking it again changed the agreed price.
  11. A signature could survive a price change that came at the same moment.
  12. With an Android app and no phone web app, the agreement said two different things.

  Mail:
  13. A live client that added a mail domain had its mail held from that second. Mail goes from ours until the domain works.
  14. A client's web address that stopped working was never noticed. The hourly job looks, and links open on ours until
      it is back.
  15. The mail that can save a closed account could wait or be dropped.
  16. "Verified" but refused told nobody, and one mail went round for ever.
  17. A mail could go out twice when Resend's answer did not arrive. Each has a key of its own now.
  18. One client's waiting mail stopped everybody's when Resend was full.
  19. Mail in a client's name still said HostelPalika in its subject and text.
  20. One bad address could lose a page of 100 mails.

  Client apps:
  21. An update made a client's app into ours, talking to our address. The job looks for the client's address in what it
      is about to publish.
  22. Notifications turned off in the client's app silenced that hostel in ours too.
  23. After the client's app was taken off a phone, an SOS could reach nobody. Urgent ones ring in both apps.
  24. The app forgot a changed address while the brand was Off or in Preview.
  25. Two computers with the same browser counted as one.
  26. Built app files could be downloaded by anybody, as the repository is public. They are locked with a password.
  27. "Open" from our phone web app lost the sign-in when the package has no phone web app.

  **Left:** J2 to J4 again on the live address. Live notifications arrive on the person's own channel, so an open page on
  a client's address can still get one of their other hostel's; the list there does not show it.

## L. Wow Residency

- ◐ **L1. The real offer.** *Needs: C1.* The PDF of 13 December was only a demo (owner, 2026-12-19), so
  nothing in it binds us. Write the offer fresh from §2, §4, §6 and §12. **Owner:** send it.
  *2026-12-24:* written, three pages, marked Draft until the prices are agreed. Not kept here: this repository is public.
- ☐ **L2. Their side.** *Needs: L1 accepted.* **Wow:** D-U-N-S number and Play account first, as they
  take longest; then our access, logo, colour, store text, privacy page and DNS records.
- ☐ **L3. Preview.** *Needs: K3, L2.* Their real address, mail and app, for the testers they name only.
  Everyone else stays on HostelPalika.
- ☐ **L4. Live.** *Needs: L3 approved by Wow, second half paid.* Turn on, offer the move to their
  residents, and watch logins, errors, mail and payments. hostelpalika.com keeps working for them, and
  Off is the way back.

## M. Later

- ☐ **M1. App Store.** Needs the client's own Apple account, with the client as the one who submits.

---

## 11. Adding a client, every time

Superadmin → Native Branding → **Guide** has every step with what to press, who does it and when; a client's own page has the same
under each step, with its names filled in (web and app; text: `packages/shared/src/plans/native-guide.ts`). In short:

1. The owner sends the package they built from their portal. Read it, check the app's ID, and press **Accept**, or add any hostel yourself. Skip below what the package does not have.
2. The owner signs the agreement and pays the first half of setup. The work starts here.
3. Name, logo, icon and colour are filled in from the package. Add the support contact.
4. DNS: one address record and the mail records. Checked automatically.
5. Play account open, our access accepted. Signing key, Google sign-in and the client's own Firebase project made. Store listing and data safety form filled in.
6. Press **Ready to test**. State is **Preview**, for 3 days.
7. The owner approves, or says what is wrong: fix it and press Ready to test again.
8. They pay the second half. If they want it before Google is done with the app, press **Open to everybody, free**.
9. Everything works: press **Go live**. The first period starts that day, and they have 7 days to pay it.

## 12. The agreement

**The agreement says:** what is in the package and its price, and only the terms that package needs; it is rented and the software stays Softmato's; 3 days to
test it, 7 days to pay the first period, start, end, 3 grace days, and what Off and Ended mean; removing our store access or the DNS records ends the service, and fees paid
are not returned; store approval is not guaranteed, and a rejection is fixed free where a fix exists;
our credit stays; whose data it is, and that Softmato processes it.

## Sources

- Google, white-label practice: <https://support.google.com/googleplay/android-developer/answer/15884185>
- Apple, guidelines 4.2.6 and 4.3: <https://developer.apple.com/app-store/review/guidelines/>
- Vercel, free plan is non-commercial: <https://vercel.com/docs/limits/fair-use-guidelines>, price: <https://vercel.com/pricing>
- GitHub, private build minutes: <https://docs.github.com/en/billing/concepts/product-billing/github-actions>
- Cloudflare, customer domains: <https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/>
- Cloudflare, Worker limits: <https://developers.cloudflare.com/workers/platform/limits/>
- Next.js on our own server: <https://nextjs.org/docs/app/guides/self-hosting>
- Resend, domains: <https://resend.com/docs/api-reference/domains/create-domain>, limits: <https://resend.com/pricing>
- Expo, building on our own machines: <https://docs.expo.dev/build-reference/local-builds/>, limits: <https://expo.dev/pricing>
