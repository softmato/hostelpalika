# Native Branding: handoff, 2026-12-23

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

1. **F3, the last walk:** owner, warden, cook and resident in a client's phone web app (only the guardian is done), and the
   receipt sheet (`/app/receipt-sheet.html`), which got the client's name and colour last.
2. **H3:** write the checklist for client apps in `docs/MOBILE_RELEASE.md` and give the owner the clicks: a company Expo
   project (its id goes in `apps/mobile/brands/project.json`), a Google service account, a Firebase app per client.
3. **H4 to H7**, then I, J, K1. H4 and H5 need no account to be written and tested here.

Things already worked out for them:

- A client's phone app talks to its client's own address. A session made there is good only there (G1), so Kotlin and
  Swift must use the same address; `brand-copy.mjs` sets it.
- When a client's brand ends, its address may be gone. `GET /public/brand?app=<package>` on our address can still tell
  the app, so it can say "We have moved".
- `eas build` in the copy needs `EAS_NO_VCS=1`, because the copy is no git repository.
- I1: with Native on, the owner's Branding form still edits the hidden Inside branding; there is no Pay button for native
  bills and no go-live or bill button for superadmin yet; an owner's status route is needed. For Demo Residency use
  go-live with `free` and a setup price of 0.
- Names under hostelpalika.com share our login cookies, so D1 and D3 must be proved again on an outside name before the
  first real client.
- `app.json`'s microphone text has garbled characters. Fixing it moves our app's fingerprint, so only with a new store build.
- The design references named in `CLAUDE.md` (`ui_inspiration_folder/`) are not on this computer. `docs/DESIGN.md` and
  `apps/mobile/src/app/ui-preview.tsx` were used instead.

## To tell the owner with the next report

- Hostels with Inside Custom Branding get their look on a few more mails than before.
- While a client's mail domain is broken, all security mail and SOS go from ours; other mail waits, up to 7 days.
- A client cannot go live before its mail domain works.
- A person with a second hostel signs in once at our address after a client is switched off (G1's security fix).
- Not from this work: 14 old failing app tests and one test file (calendar, format, hostel statement, public queries),
  20 web lint errors and 3 app lint errors.

## Waiting for the owner

- **Release 1** (B to G) to `main`: ask. Release 2 after H, release 3 after I.
- After it: rename "Custom Branding" to "Inside Custom Branding" on the live Plans page, and OK the index migration
  (`heldmails`, `movecodes`).
- Cloudflare, for Demo Residency: records `clients.hostelpalika.com` and `demo-residency.hostelpalika.com`, and the changed
  standby switch. Before the first outside client: the card, Cloudflare for SaaS, and a token for custom hostnames only
  (`CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_HOSTNAMES_TOKEN` on the VPS).
- A full-access Resend key as `RESEND_DOMAINS_KEY`. Check that the VPS's R2 key may change a bucket's CORS.
- Before H6: a card and a small limit on GitHub. Before I5: a lawyer. Wow Residency's DNS, through their developer.
