# Mobile release & OTA runbook

How a build gets made, what an over-the-air update can and cannot change, and
the three things that work on a hand-installed APK and then silently stop
working once the app is distributed by a store.

Everything here is run from `apps/mobile`.

---

## 1. Before the first build

Two checks, both cheap, both expensive to skip.

### 1.1 Confirm EAS is signing with the keystore we already committed to

This is the single most important pre-flight check, because getting it wrong is
invisible: the build succeeds, the APK installs, and **Google sign-in and app
links are both dead** on it with nothing saying why.

Three separate things are pinned to one signing certificate:

| Pinned to it | Where |
|---|---|
| The Android OAuth client that lets the app talk to Google at all | Google Cloud project `567374505362` |
| The Digital Asset Links statement that makes `https://…` links open the app | `apps/web/public/.well-known/assetlinks.json` |
| Every future update Android will accept as an update to *this* app | Android itself |

The certificate they are pinned to is:

```
SHA-1    A8:D5:01:5D:75:7A:07:32:09:8C:C8:3D:0C:21:8C:46:9C:91:45:27
SHA-256  AA:45:1C:E1:DC:30:3E:BB:BC:D4:27:A1:AC:76:EE:05:BF:7F:A5:54:69:E6:B4:98:74:0E:78:7F:62:31:E8:E1
```

Check what EAS holds:

```bash
eas credentials --platform android
```

If EAS has no Android keystore it will offer to **generate** one, and a
generated keystore has a different fingerprint — which breaks all three rows
above at once. Upload the existing one instead; it is at
`apps/mobile/credentials/android/keystore.jks` with its passwords in
`apps/mobile/credentials.json` (both gitignored, both must be backed up
somewhere that is not this laptop — losing them means never being able to
update the app on Play again).

After the build, the EAS build log prints the fingerprint it signed with.
Compare it to the SHA-256 above before handing the APK to anyone.

### 1.2 Push notifications need the FCM key on EAS

`google-services.json` is already uploaded as the `GOOGLE_SERVICES_JSON` file
variable in all three environments, so the build has it. What it does **not**
cover is the server's permission to send: that is the Firebase service account,
and it is the thing that failed silently once already — Expo's tickets came back
`ok` and only the *receipts* carried the 403.

---

## 2. The builds

Four production profiles, split by **what the artefact is for**, not by
platform. All four share `channel: "production"`, so one update reaches every
one of them.

| Profile | Artefact | For |
|---|---|---|
| `production` | Android APK | Install on a phone and try it |
| `production-ios` | iOS ad-hoc IPA | Install on a registered iPhone and try it |
| `store-android` | AAB | Play Console submission |
| `store-ios` | IPA | App Store Connect submission |

### 2.1 Android APK — install and test

```bash
eas build --profile production --platform android
```

EAS prints an install URL and a QR code when it finishes. Open it on the phone
and install. Nothing else is needed; the APK is signed with the key from §1.1
and points at the deployed API.

### 2.2 iOS — install and test

There is no iOS equivalent of "send someone the APK". Apple authorises every
install, and the two ways it does so are the two profiles above.

Either way, **the membership has to be paid and active first**. Apple issues no
distribution certificate without one, so EAS cannot build at all — see §5.

On the first iOS build EAS asks for the Apple ID and then creates the
distribution certificate, the provisioning profile and the push key itself. It
also registers the **Associated Domains** capability, because `app.json`
declares one.

#### TestFlight — `store-ios`

Apple hosts the build and the tester installs Apple's TestFlight app. Nothing to
register, nothing for the tester to do but tap a link, and it exercises the same
pipeline as a real submission — so certificate and App Store Connect problems
surface now rather than on release day.

```bash
eas build --profile store-ios --platform ios
eas submit --profile production --platform ios
```

The app record in App Store Connect has to exist; `eas submit` offers to create
it. Testers are then added there:

- **Internal** (up to 100) need an App Store Connect user role on your team, and
  get the build within minutes of processing. No review.
- **External** (up to 10,000) need only an email or a public link, but the
  *first* build sent to them goes through a Beta App Review — usually about a
  day, and far lighter than App Store review. Later builds are immediate.

#### Ad-hoc — `production-ios`

Apple installs only onto a list of devices you registered in advance, by UDID.
No review at any point, so it is the fastest way to iterate, at the cost of a
fiddlier step for whoever is testing.

The device has to be registered **before** the build — a build made first will
not install on a device registered afterwards, and you would have to build
again.

```bash
eas device:create
```

Pick the "website" method and send the link; opening it on the iPhone and
installing the profile it offers registers the UDID. Then:

```bash
eas build --profile production-ios --platform ios
```

The 100-device allowance resets only at annual renewal, so do not burn slots on
devices that will not actually test.

### 2.3 Store artefacts — only when the tested build is good

```bash
eas build --profile store-android --platform android    # AAB for Play
eas build --profile store-ios --platform ios            # IPA for App Store
```

Submit with `eas submit --profile production --platform android` (uploads to the
Play *internal* track as a draft, per `eas.json`) or `--platform ios`.

---

## 3. OTA updates

### 3.1 What it is

`eas update` publishes the **JavaScript bundle and its assets** to a channel.
Apps built against that channel download it and run it instead of the bundle
they shipped with. No store review, no reinstall, no version bump.

```bash
eas update --channel production --message "Fix the totals on the statement screen"
```

Channels are already created and each is bound 1:1 to a branch of the same name:
`production`, `preview`, `development`.

### 3.2 When the user actually sees it

Not immediately, and this trips everyone up once.

The app is configured with `fallbackToCacheTimeout: 0`, which means it **launches
from the bundle it already has** and downloads the new one in the background.
The new bundle runs on the **next cold start**. So:

- Open the app → still the old version, update downloading
- Fully close it and open it again → new version

That is deliberate. The alternative is holding the splash screen while the phone
downloads a bundle over a Nepali mobile connection, which is the one thing the
app's boot path is written to avoid.

### 3.3 What an update can and cannot change

This is the rule that matters, and it is enforced by `runtimeVersion`. An update
only reaches builds whose runtime version matches the one it was published
against.

The policy is **`fingerprint`**: the runtime version is a hash computed from the
project's actual native dependency graph. It moves by itself whenever the native
side changes.

| Change | Reaches existing builds by OTA? |
|---|---|
| Screens, layout, copy, colours, logic, API calls | **Yes** |
| Images, fonts, other bundled assets | **Yes** |
| Adding or upgrading a native package (`expo-*`, anything with native code) | No — new build |
| Adding or changing an `app.json` plugin | No — new build |
| Permissions, app icon, splash, bundle id, deep-link filters | No — new build |
| Bumping `version` in `app.json` — it is hashed into the fingerprint (`versionCode` is not; EAS keeps it remotely) | No — new build |
| Expo SDK upgrade | No — new build |

**Nothing bad happens when you get this wrong** — and that is precisely the
problem. Publishing an update whose fingerprint no longer matches any build does
not error; it publishes to a runtime version nobody is running, and reaches
zero phones. Check before you publish:

```bash
npx expo-updates fingerprint:generate --platform android | npx json hash
```

Or without a JSON tool — the command prints one large object and the field
wanted is `hash`:

```bash
npx expo-updates fingerprint:generate --platform android
```

Compare it to the fingerprint on the build in the EAS dashboard. If they differ,
the change needs a new binary, not an update.

**Before that, from the repository root: `npm run mobile:fingerprint`.** It says whether this tree still has the
fingerprint saved in `apps/mobile/scripts/fingerprint.json` and names what moved; CI runs it too. Its number is
its own (no `google-services.json`, one form of line endings), so compare it only with the saved file, never with
EAS. When a new store build is meant, add `-- --write` and commit the file with the change.

The app's own `package.json` scripts, `eas.json` and `.gitignore` are inputs as well: a line added to any of them
moves the runtime version.

Two non-obvious inputs, and they share one failure:

**`google-services.json` is part of the fingerprint**, and so is **every
environment variable `app.config.js` reads** — today that is
`EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, which decides whether the Google sign-in
plugin is registered. The fingerprint hashes the *resolved config*, not the
native output, so a variable that only ever affects `Info.plist` still moves the
runtime version on Android too.

The consequence in both cases is the same: `apps/mobile/.env` and the EAS
environment have to agree. A fingerprint computed on a laptop whose `.env`
disagrees with EAS matches no build, and every update published from it reaches
zero phones — silently, as always. `eas env:list --environment production` is
the check.

If `google-services.json` is ever regenerated in the Firebase console,
re-upload it:

```bash
eas env:create --name GOOGLE_SERVICES_JSON --type file \
  --value ./google-services.json --visibility secret \
  --environment development --environment preview --environment production --force
```

A third input, and the one that fails a build rather than an update:
**`node_modules` has to be a clean install.** The fingerprint hashes each
autolinked native package's whole directory, so anything a local tool writes in
there moves the runtime version on this laptop and nowhere else.

Opening `apps/mobile/android` in an Eclipse-based Gradle IDE does exactly that.
Buildship drops `.classpath`, `.project` and `.settings/` into every Gradle
subproject — and for a React Native app the autolinked native modules *are*
subprojects, so ten of them under `node_modules` get the treatment — while the
same pass strips the deprecated `package=` attribute out of their
`AndroidManifest.xml`. None of it changes what the build produces. All of it
changes the hash.

`.fingerprintignore` now covers the Buildship files — `.classpath`, `.project`,
`.settings/`, and the `bin/` and `.kotlin/` output it compiles into inside
`android/` and the `*-gradle-plugin` directories (a `bin/` copy of their Kotlin
sources is what moved `expo-modules-core` and `expo-updates`). Fingerprint's own
defaults only skip `build/`, `.gradle/` and `.cxx/` in those places. The
manifest rewrite cannot be covered the same way — a library's manifest is a real
native input and has to stay hashed — so the rule is to reinstall before
releasing from a tree whose Android project has been opened in an IDE:

```bash
cd apps/mobile && npm ci
```

`npm ci` and never `npm install`: the lockfile is npm 10's, and the npm on this
machine rewrites it (see the `@emnapi/*` devDependencies and why they are
pinned). `npm ci` installs the lockfile without touching it.

An `eas build` catches this loudly — it stops at **Configure expo-updates** with
`Runtime version mismatch` and prints the offending directories. An `eas update`
does not catch it at all.

The `fingerprint` policy was chosen over `appVersion` for exactly this: with
`appVersion`, the runtime version only moves when someone remembers to bump it,
and forgetting means an OTA carrying JS that calls a native module the installed
binary does not contain — which is not a silent miss, it is a crash on a user's
phone. This app has a local native module (`modules/hostelhub-downloads`), so
that is not hypothetical.

### 3.4 Rolling one back

```bash
eas update:rollback --channel production
```

Which is another reason updates apply on the next launch rather than mid-session:
a bad update is one relaunch away from being gone, not a store review away.

---

## 4. What breaks after the store submission

Three things work perfectly on the APK you install by hand and then stop working
for anyone who installs from Play or the App Store. All three are fixed in a
console, not in code — no rebuild, no resubmission, no OTA.

### 4.1 Google sign-in, on Play installs only

Uploading an AAB does not ship our signature. **Play App Signing** strips the
upload key, re-signs with a key Google generates, and the app on a user's phone
carries a fingerprint that exists nowhere in this project. Google matches
`com.softmato.hostelpalika` + signing SHA-1 against the OAuth client — so sign-in
fails for every Play install while working on every APK handed out directly,
which is what makes it expensive to find.

**Fix:** Play Console → Test and release → Setup → App signing → *App signing key
certificate*. Add that SHA-1 as **another** Android OAuth client in Google Cloud
project `567374505362`. Keep the existing one — APKs distributed outside Play
still carry it.

### 4.2 App links, on Play installs only

The same fingerprint, the same cause. `assetlinks.json` lists the certificate
Android verifies the domain claim against, and the Play-signed one is not in it.
Links quietly go back to opening a browser tab.

**Fix:** add the Play App Signing SHA-256 to the array in
`apps/web/public/.well-known/assetlinks.json` and deploy. **Add, do not
replace** — the array holds as many as needed and directly-installed APKs still
carry the original.

### 4.3 Universal links on iOS have never worked yet

Android's half is committed; iOS's is not, because the file has to name an Apple
Team ID that did not exist when it was written. `ios.associatedDomains` is
already declared in `app.json`, and the server route is already written.

**Fix:** set `APPLE_APP_ID_PREFIX` on the Vercel deployment to
`<Apple Team ID>.com.softmato.hostelpalika` (Apple Developer → Membership) and
redeploy. `/.well-known/apple-app-site-association` answers 404 until then, which
is why nothing is broken today — iOS simply never claims the domain.

### 4.4 Google sign-in in the web app (iPhone Home Screen)

Android's app uses the phone's own account picker and the web app on Chrome uses
the browser's. Browsers on an iPhone have neither, and a Home Screen app cannot
hear back from Google's pop-up, so there the app goes to Google's page and comes
back to `/app` (`apps/mobile/web/google-redirect.ts`).

**Needs:** `https://hostelpalika.com/app` under *Authorised redirect URIs* of the
**web** OAuth client in Google Cloud project `567374505362`. Add it **before**
the code is deployed; without it Google stops on `redirect_uri_mismatch`.

---

## 5. Prerequisites for the iOS build

### Done

**The iOS OAuth client exists** — `567374505362-ghbjtn0n1u4j6ccfb8ggsu3v5ui705m7`,
a third client in the same Google Cloud project as the web and Android ones,
bundle id `com.softmato.hostelpalika`. It is set in `apps/mobile/.env` and as an EAS
environment variable in all three environments, so Google sign-in is live on iOS.

`app.config.js` derives the URL scheme from that id rather than storing it
separately, which is worth knowing because the two *must* match and Google gives
you both. The derived value was checked against the `REVERSED_CLIENT_ID` in the
plist Google issued: identical.

### Outstanding

| What | Why | Where |
|---|---|---|
| **An active paid membership** | Apple issues no distribution certificate without one, so there is no iOS build of any kind — TestFlight or ad-hoc — until the $99 clears. Verified documents alone is not enough. | Apple Developer |
| `APPLE_APP_ID_PREFIX` | Universal links — see §4.3. Not needed to build. | Vercel env |
| An **APNs key** | Push. EAS offers to create it during the first iOS build; accept. | EAS prompt |
| **"Update available" on iOS** | Built, never run — nothing is on the App Store for Apple's lookup to report. Verify on the first App Store release; checklist in `MOBILE_APP_PHASES.md` M10. | `lib/app-version.ts` |

---

## 6. A native rebuild loses nothing

Worth stating plainly, because it is the usual worry with a prebuild workflow:
`android/` and `ios/` are **generated**, gitignored, and regenerated from
`app.json` + `app.config.js` + the installed plugins on every EAS build.

This was verified rather than assumed — `expo prebuild --clean` was run against
the existing `android/` and the resulting `AndroidManifest.xml`,
`app/build.gradle`, `gradle.properties` and `settings.gradle` came back
identical. There is no hand-written native code in this project outside
`modules/hostelhub-downloads`, which is a proper local Expo module and is
autolinked like any other.

So: never edit anything under `android/` or `ios/`. A change made there survives
until the next prebuild and then vanishes, most likely in a cloud build where
nobody is watching. Put it in a config plugin instead — `app.config.js` is
already one.

---

## 7. Queued for the next native build

Play Console recommendations on release 31 (2026-10-30), held back so build 33
could ship its crash/ANR/lag fixes without spending another build. Do these in
the next build, each tested on a phone before publishing.

- [ ] **Edge-to-edge deprecated APIs** — remove `RNStatusBar.setTranslucent` /
  `setBackgroundColor("transparent")` in `apps/mobile/src/app/_layout.tsx`
  (an Expo Go workaround, a no-op in real builds; it is our one caller of
  `setStatusBarColor`). The rest of the warning is React Native's
  `WindowUtilKt` / `StatusBarModule` and material's bottom sheet — clears with
  an RN/Expo upgrade. JS-only, so it can also ship as an OTA.
- [ ] **R8 optimization** — `withReleaseMinify.js` should switch the release
  build to `proguard-android-optimize.txt` and set
  `android.r8.optimizedResourceShrinking=true`. Before that, add keep rules for
  everything found by name: `com.facebook.react.fabric.mounting.MountingManager`
  (`getViewExists`, `updatePropsSynchronously` — read by reflection in the
  Reanimated patch, `scripts/patch-native-deps.mjs`) and the existing MapLibre
  rule. Test every map screen, animations, sign-in and push on the APK.
- Not planned: the portrait lock (Android 16 ignores it only on ≥600 dp
  screens; tablet layouts are their own project), the `BitmapFactory`
  downsampling note (a library, `N7.b.c` in the R8 mapping), and AGP 9 (Expo/RN
  own the Gradle plugin version).

---

## 8. Client apps and the Release button

A client's app is this app in the client's name (`docs/NATIVE_BRANDING.md` §8 and H). It is made from
`apps/mobile/brands/<client>/` and released by GitHub, never from a laptop. `<CLIENT>` below is that folder's name in
capitals, for example `DEMORESIDENCY`.

### 8.1 Once, for all clients (owner)

- [ ] **Expo project.** Sign in at <https://expo.dev> as `softmatotechnology` → **Create a project** → name
  `hostel-clients` → open it → copy the **Project ID**. It goes into `apps/mobile/brands/project.json` as `projectId`
  (send it to Claude; it is not a secret).
- [ ] **Expo tokens.** The same account → **Account settings → Access tokens → Create token**, named `github`. In GitHub:
  the repository → **Settings → Secrets and variables → Actions → New repository secret** → `EXPO_CLIENTS_TOKEN`. Do the
  same in the account of our own app and save it as `EXPO_TOKEN`.
- [ ] **Push security.** If **Enhanced security for push notifications** is on for `softmatotechnology`, make one more
  token there and put it as `EXPO_CLIENTS_ACCESS_TOKEN` in the VPS's `.env` and in Vercel. If it is off, nothing to do.
- [ ] **Uploads to Google Play.** <https://console.cloud.google.com> → the project of our Google sign-in → **APIs & Services
  → Library** → *Google Play Android Developer API* → **Enable**. Then **IAM & Admin → Service accounts → Create service
  account**, name `play-uploads`, no roles → open it → **Keys → Add key → JSON**. Paste the whole file as the GitHub
  secret `PLAY_SERVICE_ACCOUNT`. Note its e-mail address: every client's Play account invites it.
- [ ] **GitHub, not secret:** **Settings → Secrets and variables → Actions → Variables** → `GOOGLE_WEB_CLIENT_ID` = the web
  client id we already use (`NEXT_PUBLIC_GOOGLE_CLIENT_ID`).
- [ ] **Our own app on the button.** Secret `HOSTELPALIKA_GOOGLE_SERVICES` = the text of `apps/mobile/google-services.json`.
  Our signing key stays at Expo, as today. And secret `HOSTELPALIKA_FILE_PASSWORD` = a new random password of 20
  characters or more, kept in the offline folder too: it opens our built files (8.4).
- [ ] **Money.** GitHub → the organization → **Settings → Billing** → a card, and a spending limit of a few dollars. A new
  build takes many of the free minutes; an update takes few.

### 8.2 For each client

Superadmin shows the same steps, shorter (`packages/shared/src/plans/native-guide.ts`). Change both.

1. **The folder**, by Claude: `apps/mobile/brands/<client>/` with `brand.json` and six pictures. The folder, the record's
   short name in superadmin and the end of the app id are the same word.
2. **Google Play account.** The client opens it in their own name (D-U-N-S number first) and invites, under **Users and
   permissions**, the owner as admin and the `play-uploads` address with the **Releases** permissions.
3. **The upload key**, once in the app's life, on the owner's PC with an offline folder:

   ```powershell
   node apps/mobile/scripts/brand-key.mjs demoresidency "E:\Offline keys"
   ```

   It prints the command that puts the key into GitHub as `<CLIENT>_SIGNING`, and two fingerprints for steps 4 and 6.
   The password in `<client>-signing.json` also opens the client's built files (8.4). Keep the folder
   offline and never make a second key: Google takes updates only from the first.
4. **Google sign-in.** Google Cloud → the project of our Google sign-in → **APIs & Services → Credentials → Create
   credentials → OAuth client ID → Android**: package `com.softmato.<client>`, the **SHA-1** from step 3. Once the app is
   on Play, make a second one with the SHA-1 from **Play Console → App integrity → App signing**. No file to copy.
5. **Notifications.** <https://console.firebase.google.com> → **Add project** → `hostel-<client>`, without Analytics: one
   project for each client, as [Google asks for apps sold under different names](https://firebase.google.com/docs/projects/dev-workflows/general-best-practices),
   and one project takes 30 apps at most. In it: **Add app → Android**, package `com.softmato.<client>`, the SHA-1 left
   empty (step 4 has it, and Google takes that pair once) → download `google-services.json` → its text is the GitHub secret `<CLIENT>_GOOGLE_SERVICES`. Set it once and leave it:
   the file is part of the update number, so a newer copy cuts installed apps off from updates. Then expo.dev →
   `hostel-clients` → **Credentials → Android → com.softmato.<client> → FCM V1 service account key** → upload the file
   from this Firebase project's **Project settings → Service accounts → Generate new private key**.
6. **Links.** Superadmin → Native Branding → the client → **App**: paste the **SHA-256** from step 3, and Google Play's own
   from **App signing** once there is one. `https://<their address>/.well-known/assetlinks.json` then names the app.
7. **Test.** GitHub → **Actions → Release the apps → Run workflow**: *new build*, the client's name, *test*. The APK is on
   the run's page, locked: open it as in 8.4. Check a notification tap and a mailed link with our app installed beside it.
8. **The first store build.** The same with *real*. It ends red at *Send to Google Play*, because Google takes the first
   version of a new app only by hand: download the file from the run's page, open it as in 8.4 and upload it under **Testing → Internal
   testing**. Every later one is sent by the button. Superadmin counts this first build as released.
9. **Live.** Fill in the store page and the data safety form, send it for review, and put the app's Play link in
   superadmin.

### 8.3 The button

**Actions → Release the apps → Run workflow.** *update* or *new build*; *all*, `hostelpalika` or one client; *test* or
*real*; and a few words on what changed. "All" is ours and every client whose brand is running. Each app is its own job, so
one that fails leaves the others alone, and superadmin → Native Branding then shows it as behind.

An update reaches only installed apps with the same update number (§3.3). For our app the job checks that before it sends
anything. For a client, superadmin says **Needs a new build**. A client's update is also exported and looked at before it
goes out: a bundle without the client's address in it stops the job, and nothing is published.

**Before our own app moves to the button for real:** press it with *update*, *all*, *test* and see it arrive on a test
phone; then break the client's job on purpose, for example with a wrong secret, and see ours stay green.

### 8.4 Opening a built file

The repository is public, so anybody signed in to GitHub can download what a run leaves on its page. The app file there is
locked (`<app>.apk.enc` for *test*, `<app>.aab.enc` for *real*). Download it, unpack the zip, and in that folder:

```powershell
& "C:\Program Files\Git\mingw64\bin\openssl.exe" enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in demoresidency.apk.enc -out demoresidency.apk
```

It asks for the password. For a client it is `keystorePassword` in `<client>-signing.json`, in the offline folder of step
8.2.3; for our own app it is `HOSTELPALIKA_FILE_PASSWORD`. The run's page prints the command with the right names. `bad
decrypt` means a wrong password. Google Play gets the open file straight from the job.
