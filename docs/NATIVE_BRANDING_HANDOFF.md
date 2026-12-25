# Native Branding: handoff, 2026-12-24

The plan and the state of every task are in `docs/NATIVE_BRANDING.md`; read it whole first. This file holds only what
the plan does not: how to work here, what was learned, and what the owner still has to hear or do.

## The owner's rules for this work

- Go in order through phase J, then K1. **K2, L and M wait for the owner.** Do not stop between tasks. Web first, then
  Android, iPhone last.
- After each phase: a short table of what works, what was tested, and what is needed from the owner. Simple words.
- Ask first, every time, before: pushing or merging to `main` (it releases, and uses paid build minutes, so in big batches);
  writing to the live database (one exception is allowed: Demo Residency, made through our normal screens, hidden from the
  public list); changing DNS, Cloudflare, Google, Vercel, Resend or a store; spending money; touching the owner's phone.
- Never start an EAS build, submit or update.
- For a step marked Owner: the exact clicks once, mark it ◐, take the next task.
- HostelPalika's own site and app must behave exactly as before when there is no brand.
- Commit only this work's files, with **no co-author line**, and never skip the hooks. Push the branch only. **Open no pull
  request**: one that touches `server/**` starts paid Go tests.
- This PC has 7.5 GB of memory: heavy checks one at a time, and no Go edits while a Go test run is compiling.

## Where things are

- Worktree `D:\hostel-management-software\.claude\worktrees\native-branding`, branch `native-branding`. Never work in
  `D:\hostel-management-software` itself, never touch the git stash: both hold other sessions' work.
- The root `.env` in the main folder names the **live** database. Everything here runs on Docker's Mongo at
  `127.0.0.1:27018` (`hostelpalika-mongo-1`), never 27017.
- `.claude/launch.json` and `.claude/nb/` are not in git and stay in this worktree:

| Tool | What it does |
|---|---|
| launch `nb-web`, `nb-go`, `nb-front` | The site on :3100, Go on :8090, and a stand-in for Caddy on **:3200**, the address to open. `http://localhost:3200` is ours, `http://wow.localhost:3200` a live client, `http://soon.localhost:3200` one in Preview |
| launch `nb-record` | The TypeScript server for recordings, on its own database `hostelpalika_contract_nbrec` |
| `nb-webcheck2.sh` | Every web and app check, one after another; logs in `$TEMP/nb-<name>.log` |
| `nb-goall.sh` | Vet and the whole Go suite except the router, then builds the router tests as `$TEMP/nb-router.test.exe` |
| `nb-lane.sh N regex` | Part of the API replay on its own database; four run side by side |
| `nb-walk.mjs`, `walk-read.mjs` | Every screen of the phone web app for each role on a client's address, and a reader for what it wrote |
| `shot.mjs`, `life.mjs` | A picture of any page as anybody, and one client's whole life with its end date moved |
| `same_numbers.py`, `pdf_look.py` | G3's and B6's before-and-after checks, against `nb-go` |

- Recording: `export PATH="/c/msys64/ucrt64/bin:$PATH"`, build `./cmd/dev`, then
  `CONTRACT_DB=hostelpalika_contract_nbrec <exe> record -base http://localhost:3100 -fixture <file>`. Exit 127 means that
  PATH is missing.
- Stopping `nb-web` or `nb-record` leaves a node process on port 3100. Check that its command line says
  `native-branding`, then stop it.
- The browser database is `hostelpalika_contract_nbweb`. Password: the constant `Password` in
  `server/internal/contract/fixture/fixture.go`. People: `resident@`, `admin@` (PIN 1234), `guardian@`, `two.homes@`
  and `super@contract.test`, `kitchen@cook.local`. Switch the client off or on with `offAt` in `nativebrands`
  (slug `live`); it shows within half a minute.
- The phone web app for that setup: in `apps/mobile`, `EXPO_PUBLIC_API_URL=http://localhost:3200
  EXPO_PUBLIC_SITE_URL=http://localhost:3200 node scripts/export-pwa.mjs`.

## What to do next

0. **Everything is on one branch now:** `claude/native-branding-page-2f8b25` holds the packages page, the reviewers' 27 fixes and the
   two rules for fewer mails (`native-branding` was merged into it on 2026-12-24, and is not worked on any more). **Live since 2026-12-24** (`a496e100`).
   The owner still runs `eas update`, because app screens changed.
   **Since then, not live (owner, 2026-12-25):** an address under our own name as a choice, the web app for iPhone only, one
   Firebase project per client (§2, `MOBILE_RELEASE.md` 8.2), and no Contact sales: the owner sends the package they built from the
   portal, and superadmin presses **Set up** on it (I4; `nativebranding/request.go`). The page's design round is on `claude/elastic-varahamihira-0e3d7d`.
   Before the first client under our name, the owner adds one Cloudflare record, `*` → CNAME → `clients.hostelpalika.com`, proxied,
   and the standby switch is deployed again (`server/deploy/switch`, new `ROUTES`).
1. **J1 on the live address:** Demo Residency has its DNS (checked 2026-12-24: both names reach our server). It needs the mail
   domain, with the owner's yes. Then J2, J3 and J5 again there, on real phones. What could be proved on this computer is written under each.
2. **K1** again after that, for phases A and J. What it found so far is under it, fixed. K2 was done here, at the owner's
   wish; its twelve findings are under K3, fixed. L and M wait for the owner.

Things worth knowing:

- A client's phone app talks to its client's own address. A session made there is good only there (G1), so Kotlin and
  Swift must use the same address; `brand-copy.mjs` sets it.
- When a client's brand ends, its address may be gone, so its app asks our address (`GET /public/brand?app=<package>`) and
  says "We have moved" (`client-over.tsx`).
- `eas build` in the copy needs `EAS_NO_VCS=1`, because the copy is no git repository.
- A client's Firebase file (a GitHub secret) is part of its app's update number. Never replace it once the app is out.
- The owner's and the superadmin's pages are Go only, except the owner's read (`GET /hostel-admin/native-branding`), which
  the standby also answers; there `paused` hides everything that would change something.
- The agreement's English lives in Go and is copied to `packages/shared/src/constants/native-agreement.en.json` by its test
  (`UPDATE_GOLDEN=1`); the Nepali reading copy must have the same sections, and a test says so.
- The user guide's two chapters are written, not in git: the owner's session has the file
  `guide-chapters-native-branding.py`. It puts them into `guide-content/content.json`; pushing that is the owner's yes.
- For Demo Residency use go-live with `free` and a setup price of 0.
- Names under hostelpalika.com share our login cookies, so D1 and D3 must be proved again on an outside name before the
  first real client.
- `app.json`'s microphone text has garbled characters. Fixing it moves our app's fingerprint, so only with a new store build.
- The design references named in `CLAUDE.md` (`ui_inspiration_folder/`) are not on this computer. `docs/DESIGN.md` and
  `apps/mobile/src/app/ui-preview.tsx` were used instead.

## To tell the owner with the next report

- Hostels with Custom Branding get their look on a few more mails than before.
- While a client's mail domain is broken, all security mail and SOS go from ours; other mail waits, up to 7 days.
- A client cannot go live before its address works, its mail domain works (only when its package has one) and the owner has signed. A free start needs no
  signature.
- Native Branding's bills are the owner's alone: wardens and partner admins do not see them on Plan billing.
- A person with a second hostel signs in once at our address after a client is switched off (G1's security fix).
- A client's short name is one word, because an app id cannot hold a hyphen: Demo Residency is `demoresidency`.
- An owner cannot pay in the app or see what Native Branding costs, because of Google's rules. They pay on the website.
  Bills already raised are listed in the app's Billing, as the plan's are.
- Not from this work: 20 web lint errors and 3 app lint errors.

## Packages and the new page (2026-12-24, branch `claude/native-branding-page-2f8b25`)

- The owner asked for a page where a hostel builds its own package, like Apple's store, with our real screens on it. What was
  built is in `NATIVE_BRANDING.md` §2 and I4.
- **Waiting for the owner:** the split of the price between the parts, the two mail choices as built, and the yes for `main`.
- **Mail, two choices** (`NATIVE_BRANDING.md` §7): from our address, or from their own domain, short (`billing@theirhostel.com`)
  or with `mail.`. Both are in their name and answer to their support email. The page shows the short one.
- **Server and data** (owner, 2026-12-24: "include more like server, database, and all, for now free, later more advanced"): one list,
  `NATIVE_INCLUDED`, on the page and in the owner's panel, web and app. Not in the agreement, so it can change later. A bigger one
  that is sold, such as their own server, becomes a part with a price.
- The two guide chapters (I6) describe the package with everything. Read them again before they go on the live guide.
- Checked on the joined branch, 2026-12-24, with the test database up from start to end: types of the website and the app, 3,896 website
  tests, 1,648 app tests, parity (0 missing), the standby switch, `go vet`, `staticcheck`, `govulncheck`, and every Go package and the
  contract suite with `-race -tags=sonic`. Lint has nothing new; one old error is on `main` already. Go database tests **skip and still
  say ok** when Mongo is down, so count the skips: only `TestAgreementRealSeals`, `TestReset` and `TestInterop` may be there.
- Looked at in a browser: the page on laptop and phone, light and dark, and "This email does not work" on a resident, web and app.
  The join itself had one fault no compiler sees: `askResend` asked for `/<id>/verify` without `/domains`. The stand-in in
  `mail_db_test.go` refuses such an address now.
- Tried by hand before, on a local demo hostel: a package chosen on the page reaches the Feedback inbox, a client added with a small
  package gets only its own steps, and a part's price changed in superadmin changes the page.
- A big Go run can fill drive C: on the owner's computer. Put `GOCACHE` and `GOTMPDIR` on E: first.

## Waiting for the owner

- ☑ The release: live 2026-12-24 (`299c3dbf`), website, server and standby, together with the online payment work. Two
  earlier tries failed on GitHub: `/get-app` waited for the database on our own address, calls to Resend and Cloudflare
  kept gin's `c` (a data race), and staticcheck found an unused value. A branch without a pull request never runs these
  checks, so before the next release run on the branch: `go test -race -tags=sonic`, `staticcheck`, `govulncheck`, and
  `/get-app` with a dead `MONGODB_URI`. Do not build the API image on the owner's computer: it stops the test database.
- ☑ The index migration on the live database, 2026-12-24: ten indexes on `heldmails`, `movecodes`, `nativebrands` and
  `subscriptioninvoices`, all empty of Native Branding rows before it.
- ☑ Names, owner 2026-12-24: **Custom Branding** and **Native Branding**. "Inside Custom Branding" is dropped everywhere;
  the live Plans page never had it.
- ☑ Cloudflare, for Demo Residency: records `clients.hostelpalika.com` and `demo-residency.hostelpalika.com`, and the changed
  standby switch, 2026-12-24.
- Cloudflare, before the first outside client: the card, Cloudflare for SaaS, and a token for custom hostnames only
  (`CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_HOSTNAMES_TOKEN` on the VPS).
- A full-access Resend key as `RESEND_DOMAINS_KEY`. Check that the VPS's R2 key may change a bucket's CORS.
- For client apps: the clicks in `docs/MOBILE_RELEASE.md`, section 8 (company Expo project, Google service account, Firebase),
  and a card with a small limit on GitHub.
- A lawyer to read the Native Branding agreement. The yes to put the two guide chapters on the live guide.
- Wow Residency's DNS, through their developer.
