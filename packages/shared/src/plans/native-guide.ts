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

/** The way in five parts, each with its steps in order. */
export const NATIVE_PHASES: { keys: string[]; title: string }[] = [
  { keys: ["agreement", "setupHalf"], title: "They sign and pay" },
  { keys: ["look", "address", "mail"], title: "Build the website" },
  { keys: ["playAccount", "appKey", "googleSignIn", "firebase", "app"], title: "Build the Android app" },
  { keys: ["preview", "approved", "setupRest"], title: "They test it" },
  { keys: ["store", "live", "period"], title: "Go live" },
];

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
      { text: "Open their request, look at their design and press Approve. You choose the setup fee and how much of it is paid first; half is filled in. The owner gets a mail to sign and pay that." },
      { text: "They cannot pay so much first? Change it under Package and bills at any time before it is paid. The bill is made again by itself." },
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
    how: [{ text: "The owner pays it online in the same place, after signing. You get a mail that day, and this step ticks itself." }, { text: "They were told that the work starts the day they pay. Start it, and tell them how it goes with Send an update." }],
    key: "setupHalf",
    tab: "money",
    title: "First payment in",
    when: "Before we start the work",
    who: "Client",
  },
  {
    how: [
      { text: "The name, logo, icon and colour are the ones they chose on their package page. Add the short name, support email and phone." },
      { text: "Ask them if this is final before you build the app. A change after that needs a new build, and that costs them a fee." },
      { text: "White text must be readable on the colour. If it is not, the page says the nearest shade that works." },
    ],
    key: "look",
    tab: "brand",
    title: "Name, logo, colour and contact",
    when: "After the first payment",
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
    when: "After the first payment. Needed to go live",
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
    how: [
      { text: "The owner is a tester from the start, and adds residents, guardians, cooks and wardens by email in their portal. You can add people here too." },
      { text: "Press Ready to test. The owner gets a mail, and has 3 days to try it. Each tester gets a button in their portal that opens the new address, already signed in. Nobody else sees it." },
    ],
    key: "preview",
    title: "Ready to test",
    when: "When the address works",
    who: "Us",
  },
  {
    how: [
      { text: "The owner tries it on a computer and a phone, and presses Approve in Settings → Native Branding. This step ticks itself." },
      { text: "If something is wrong, they write it there. You get a mail, and their 3 days stop. Fix it and press Ready to test again: they get 3 new days." },
      { text: "If they say nothing for 3 days, it pauses, and waits until they pay the rest of the setup." },
    ],
    key: "approved",
    title: "Client approved it",
    when: "In their 3 days to test",
    who: "Client",
  },
  {
    how: [{ text: "It is billed when they approve, or when their 3 days are over. They pay it online, and this step ticks itself." }],
    key: "setupRest",
    tab: "money",
    title: "Setup paid in full",
    when: "After they approve it",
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
    when: "Send it for review early. Needed to go live",
    who: "Us",
  },
  {
    how: [
      { text: "Press Go live when everything in their package works. Nothing goes live by itself. Their first period starts and is billed on the day you press it, not before." },
      { text: "Google is still checking the app? They go on with HostelPalika's app and portal, and pay nothing more. Do they want their portal now? Press Open to everybody: it is free until you press Go live." },
      { text: "Everybody in the hostel and its branches sees the new name from then on, and our app offers them the way to their own." },
    ],
    key: "live",
    title: "Live",
    when: "When the setup is paid and everything works",
    who: "Us",
  },
  {
    how: [
      { text: "It is billed on the go-live day, for the length they chose. They have 7 days to pay, and these days are part of the period." },
      { text: "If they do not pay in time, HostelPalika's name comes back. No data is lost, and paying turns it on again." },
    ],
    key: "period",
    tab: "money",
    title: "First period paid",
    when: "In the 7 days after it goes live",
    who: "Client",
  },
];

/** The steps with the client's own names filled in, or a stand-in when no client is open. */
export function nativeGuide(slug = "clientname"): NativeGuideStep[] {
  const fill = (text: string) => text.replaceAll("{client}", slug).replaceAll("{CLIENT}", slug.toUpperCase());

  return STEPS.map((step) => ({ ...step, how: step.how.map((one) => ({ ...one, ...(one.code ? { code: fill(one.code) } : {}), text: fill(one.text) })) }));
}

/** Without the steps of what a package does not have. The server leaves the same ones out. */
export const nativeStepsOf = (steps: NativeGuideStep[], parts?: readonly NativePart[]) => (parts ? steps.filter((step) => !step.part || parts.includes(step.part)) : steps);
