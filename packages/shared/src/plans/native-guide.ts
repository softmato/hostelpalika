/**
 * How platform staff take a Native Branding client from its request to live: who does each
 * step, when, and what to press. Superadmin shows it beside the steps and behind Guide, on the
 * website and in the app. The keys and their order are the server's (Go:
 * `nativebranding/owner.go` `steps`), which leaves out what a package does not have.
 * The long version, with the reasons, is docs/MOBILE_RELEASE.md §8.
 */

import type { NativePart } from "./native-brand";

export type NativeHow = {
  /** Something to copy. */
  code?: string;
  link?: { href: string; label: string };
  text: string;
};
/** Where in superadmin the step is done. */
export type NativeTab = "address" | "app" | "brand" | "money" | "steps";
export type NativeGuideStep = { how: NativeHow[]; key: string; part?: NativePart; tab?: NativeTab; title: string; when: string; who: "Client" | "Us" | "Us and client" };

const CLOUDFLARE = { href: "https://dash.cloudflare.com", label: "Open Cloudflare" };
const SECRETS = { href: "https://github.com/softmato/hostelpalika/settings/secrets/actions", label: "Open GitHub secrets" };
const PLAY = { href: "https://play.google.com/console", label: "Open Play Console" };

/** Done once, and never again for the next client. */
export const NATIVE_ONCE: { how: NativeHow[]; title: string; when: string }[] = [
  {
    how: [
      { link: CLOUDFLARE, text: "Open hostelpalika.com → DNS → Records → Add record." },
      { text: "Type: CNAME. Name: *. Target: the line below. Proxy: on (orange cloud). Save.", code: "clients.hostelpalika.com" },
    ],
    title: "Addresses under our name",
    when: "Before the first client on name.hostelpalika.com",
  },
  {
    how: [
      { link: CLOUDFLARE, text: "Open hostelpalika.com → SSL/TLS → Custom Hostnames. Add a card and turn it on. 100 addresses are free." },
      { text: "Set the fallback origin to the line below.", code: "clients.hostelpalika.com" },
      { text: "Make a token that may only edit custom hostnames. Put it and the zone id in the server's .env as CLOUDFLARE_HOSTNAMES_TOKEN and CLOUDFLARE_ZONE_ID." },
    ],
    title: "Clients' own domains",
    when: "Before the first client with their own domain",
  },
  {
    how: [
      { link: { href: "https://expo.dev", label: "Open Expo" }, text: "Sign in as softmatotechnology and create a project named hostel-clients. Send its Project ID to Claude. It is not a secret." },
      { link: SECRETS, text: "In Expo: Account settings → Access tokens → Create token. Save it in GitHub as EXPO_CLIENTS_TOKEN." },
    ],
    title: "Expo project for client apps",
    when: "Before the first Android app",
  },
  {
    how: [
      { link: { href: "https://console.cloud.google.com", label: "Open Google Cloud" }, text: "In the project of our Google sign-in: APIs & Services → Library → Google Play Android Developer API → Enable." },
      { text: "IAM & Admin → Service accounts → Create service account, named play-uploads, with no roles. Open it → Keys → Add key → JSON." },
      { link: SECRETS, text: "Paste the whole file in GitHub as PLAY_SERVICE_ACCOUNT. Note the account's email: every client's Play account invites it." },
      { text: "In GitHub, under Variables, set GOOGLE_WEB_CLIENT_ID to the web client id we already use." },
    ],
    title: "Uploads to Google Play",
    when: "Before the first Android app",
  },
];

/** Every step, in order. `{client}` is the client's short name and `{CLIENT}` the same in capitals. */
const STEPS: NativeGuideStep[] = [
  {
    how: [
      { text: "Call the owner. Agree on the package, the address and the price, and set them under Package and bills." },
      { text: "The owner signs it on the website, in their portal: Settings → Native Branding. Nobody else can sign for them." },
      { text: "If a price changes after that, they sign again." },
    ],
    key: "agreement",
    tab: "money",
    title: "Agreement signed",
    when: "First",
    who: "Client",
  },
  {
    how: [{ text: "Press Bill setup under Package and bills. It bills the first half." }, { text: "The owner pays it on the website, in Settings → Native Branding. Check their proof if they send one." }],
    key: "setupHalf",
    tab: "money",
    title: "Half of setup paid",
    when: "Before we start the work",
    who: "Client",
  },
  {
    how: [
      { text: "Fill in the name, short name, logo, icon, colour, support email and phone." },
      { text: "White text must be readable on the colour. If it is not, the page says the nearest shade that works." },
    ],
    key: "look",
    tab: "brand",
    title: "Name, logo, colour and contact",
    when: "After the first half is paid",
    who: "Us and client",
  },
  {
    how: [
      { text: "A name under ours: type it and save. The client does nothing.", code: "{client}.hostelpalika.com" },
      { text: "Their own domain: type it and save, then send them the record shown there. They add it where their domain is managed." },
      { text: "Press Check until it says it works." },
    ],
    key: "address",
    tab: "address",
    title: "Address works",
    when: "After the first half is paid. Needed to go live",
    who: "Us and client",
  },
  {
    how: [
      { text: "Type their mail domain, for example mail.theirhostel.com, and save." },
      { text: "Send the client the records shown there. They add them where their domain is managed." },
      { text: "Press Check until it says it works. DNS changes can take a few hours to show." },
    ],
    key: "mail",
    part: "mail",
    tab: "address",
    title: "Mail works",
    when: "Together with the address. Needed to go live",
    who: "Us and client",
  },
  {
    how: [
      { link: PLAY, text: "The client opens a Google Play Console account in their own name. Google asks USD 25 once, and a D-U-N-S number from a company." },
      { text: "In Users and permissions they invite you as admin, and the play-uploads email with the Releases permissions." },
    ],
    key: "playAccount",
    part: "android",
    title: "Google Play account open, we are admin",
    when: "Start it on the first day. Google checks the account first",
    who: "Client",
  },
  {
    how: [
      { text: "Ask Claude to make the app folder with this name.", code: "apps/mobile/brands/{client}" },
      { text: "On your computer, make the signing key. Do this once in the app's life.", code: 'node apps/mobile/scripts/brand-key.mjs {client} "E:\\Offline keys"' },
      { link: SECRETS, text: "Run the command it prints. It saves the key in GitHub as {CLIENT}_SIGNING." },
      { text: "Paste the SHA-256 it prints under App. Note the SHA-1 for the next step, and keep the folder offline." },
    ],
    key: "appKey",
    part: "android",
    tab: "app",
    title: "App folder and signing key",
    when: "After the name, logo and address are final",
    who: "Us",
  },
  {
    how: [
      { link: { href: "https://console.cloud.google.com/apis/credentials", label: "Open Google Cloud" }, text: "In the project of our Google sign-in: Create credentials → OAuth client ID → Android." },
      { text: "Package name:", code: "com.softmato.{client}" },
      { text: "Paste the SHA-1 from the signing key. When the app is on Google Play, make a second one with the SHA-1 from Play Console → App integrity → App signing." },
    ],
    key: "googleSignIn",
    part: "android",
    title: "Google sign-in",
    when: "After the signing key",
    who: "Us",
  },
  {
    how: [
      { code: "hostel-{client}", link: { href: "https://console.firebase.google.com", label: "Open Firebase" }, text: "Add a project with this name, without Analytics. Each client has its own." },
      { code: "com.softmato.{client}", text: "In it: Add app → Android, with this package name. Leave SHA-1 empty. Download google-services.json." },
      { link: SECRETS, text: "Paste the text of that file in GitHub as {CLIENT}_GOOGLE_SERVICES. Never change it later: installed apps would stop getting updates." },
      { text: "In Firebase: Project settings → Service accounts → Generate new private key." },
      { link: { href: "https://expo.dev", label: "Open Expo" }, text: "In Expo: hostel-clients → Credentials → Android → this package → FCM V1 service account key → upload that key." },
    ],
    key: "firebase",
    part: "android",
    title: "Firebase, for notifications",
    when: "After the signing key",
    who: "Us",
  },
  {
    how: [
      { link: { href: "https://github.com/softmato/hostelpalika/actions/workflows/release-app.yml", label: "Open Release the apps" }, text: "Press Run workflow: new build, {client}, test. Install the file on a phone and try sign-in and a notification." },
      { text: "Then the same with real. The first one ends red at Send to Google Play, because Google takes the first version only by hand." },
      { link: PLAY, text: "Download the file from that run and upload it under Testing → Internal testing. Every later version is sent by the button." },
    ],
    key: "app",
    part: "android",
    title: "App built",
    when: "After the signing key, Google sign-in and Firebase",
    who: "Us",
  },
  {
    how: [{ text: "Add the owner as a tester, by their email or phone." }, { text: "Press Show to testers. Only testers see the new name and address until you go live." }],
    key: "preview",
    title: "Shown to testers",
    when: "When the address works",
    who: "Us",
  },
  {
    how: [{ text: "The owner opens their address on a computer and an iPhone, and the Android app if they have one." }, { text: "They sign in, look at the name, logo and colour, and open a bill and a mail. Fix what they find, then mark this done." }],
    key: "approved",
    title: "Client approved it",
    when: "After they have tried it",
    who: "Client",
  },
  {
    how: [{ text: "Press Bill setup again. It bills the rest, and the owner pays it the same way." }],
    key: "setupRest",
    tab: "money",
    title: "Setup paid in full",
    when: "After they approve it",
    who: "Client",
  },
  {
    how: [{ text: "Bill the period they chose: monthly, half-yearly or yearly." }, { text: "It starts on the day you go live, not on the day they pay." }],
    key: "period",
    tab: "money",
    title: "First period paid",
    when: "Before you go live",
    who: "Client",
  },
  {
    how: [
      { link: PLAY, text: "In their Play Console, fill in the store page and the data safety form, and send the app for review." },
      { text: "When Google approves it, paste its Google Play link under App." },
    ],
    key: "store",
    part: "android",
    tab: "app",
    title: "On Google Play",
    when: "After they approve it",
    who: "Us",
  },
  {
    how: [{ text: "Press Go live. Everybody in the hostel and its branches sees the new name from then on, and the paid period starts." }, { text: "If they stop paying, it turns off after 3 extra days and they are back on HostelPalika's name. No data is lost." }],
    key: "live",
    title: "Live",
    when: "Last",
    who: "Us",
  },
];

/** The steps with the client's own names filled in, or a stand-in when no client is open. */
export function nativeGuide(slug = "clientname"): NativeGuideStep[] {
  const fill = (text: string) => text.replaceAll("{client}", slug).replaceAll("{CLIENT}", slug.toUpperCase());

  return STEPS.map((step) => ({ ...step, how: step.how.map((one) => ({ ...one, ...(one.code ? { code: fill(one.code) } : {}), text: fill(one.text) })) }));
}

/** Without the steps of what a package does not have. The server leaves the same ones out. */
export const nativeStepsOf = (steps: NativeGuideStep[], parts?: readonly NativePart[]) => (parts ? steps.filter((step) => !step.part || parts.includes(step.part)) : steps);
