import type { GlyphName } from "../constants/glyphs";

/**
 * Fonepay setup, shared by the web page and the app screen: the steps, the words
 * and the key file, so the two can never tell an owner different things.
 *
 * The order is the bank's, not ours. A hostel sends its bank the application
 * form, a photo of its business QR and a public key, and only then does the bank
 * issue a terminal ID, a username and a password. So the key is made first, and
 * the login is entered last.
 *
 * That is **Checkout by Fonepay**. Some banks issue **Dynamic QR** instead: the
 * bank makes one secret key and there is no public key at all. Both make a new QR
 * for the exact amount; only Checkout can open the resident's bank app, so that is
 * the one a hostel is told to ask for. The bank has the last word.
 */

export type FonepayType = "CHECKOUT" | "DYNAMIC_QR";

/**
 * The two as cards. `sign` is how an owner tells which one they have: they know
 * what the bank said, not the product's name. `why` is the only difference a
 * resident ever meets: Dynamic QR has no bank list, so it cannot open a bank app.
 */
export const FONEPAY_TYPES: readonly {
  name: string;
  recommended: string;
  sign: string;
  type: FonepayType;
  why: string;
}[] = [
  {
    name: "Checkout by Fonepay",
    recommended: "Recommended for web and app",
    sign: "Your bank asks for a public key.",
    type: "CHECKOUT",
    why: "On a phone, residents tap their bank and the bank app opens. On a computer, they scan the QR.",
  },
  {
    name: "Dynamic QR",
    recommended: "Recommended for web only",
    sign: "Your bank gives you a secret key.",
    type: "DYNAMIC_QR",
    why: "It cannot open the bank app. On a computer, residents scan the QR. On a phone, they must save the QR first, then scan it from their gallery.",
  },
];

export const FONEPAY_TYPES_NOTE = "Ask your bank for Checkout by Fonepay first. Use Dynamic QR if your bank does not give it.";

/** Which product the stored key is for. Only Checkout has a public half. */
export function fonepayType(config: { publicKey: string | null; secret: { configured: boolean } }): FonepayType | null {
  if (!config.secret.configured) return null;

  return config.publicKey ? "CHECKOUT" : "DYNAMIC_QR";
}

/**
 * Named after the hostel's own slug: each branch has its own key and bank, so an
 * owner may hold several of these files and must not send one to the wrong bank.
 */
export function fonepayKeyFile(slug: string | null | undefined) {
  return slug ? `fonepay-public-key-${slug}.pem` : "fonepay-public-key.pem";
}

/** What a bank asks for to register a hostel as a Fonepay merchant. */
export const FONEPAY_MERCHANT_DOCUMENTS = [
  "PAN or VAT certificate",
  "Owner's citizenship",
  "Passport-size photo",
  "Bank account details",
  "Bank's filled form",
] as const;

type Fact = { glyph: GlyphName; text: string; title: string };

/** What the bank gives for Dynamic QR. */
export const FONEPAY_DYNAMIC_QR_NEEDS: readonly Fact[] = [
  { glyph: "pricetag", text: "Most banks call it the merchant ID.", title: "Merchant code" },
  { glyph: "key", text: "Often sent as a link that opens only once.", title: "Secret key" },
  { glyph: "person", text: "For the API. They may be inside the link.", title: "Username and password" },
];

/** Said beside the form: the key is lost if the link is opened anywhere else first. */
export const FONEPAY_LINK_WARNING =
  "Did the bank send a link? Open it only when this form is open. Do not forward it: it may open only once.";

/** On the resident's own phone, when there is no bank app to open for them. */
export const FONEPAY_SAME_PHONE = "Paying on this phone? Save the QR, then scan it from your gallery in your bank app.";

/** What changes once it is on. Each line is something the server does; keep it so. */
const FONEPAY_BENEFITS: readonly Fact[] = [
  { glyph: "business", text: "Fonepay pays your bank. We never hold it.", title: "Money goes to your account" },
  { glyph: "bell-ring", text: "So do the resident, and the wardens and guardian allowed to see fees.", title: "You know at once" },
  { glyph: "checkmark-done", text: "Bill, receipt and accounts. No screenshot to check.", title: "Everything updates itself" },
];

export function fonepayBenefits(type: FonepayType): readonly Fact[] {
  const text = type === "DYNAMIC_QR" ? "Residents scan it with any bank app." : "Residents scan or tap, from any bank app.";

  return [{ glyph: "qr-code", text, title: "Rent paid in seconds" }, ...FONEPAY_BENEFITS];
}

/** How the stored details are protected. Each line is a fact about the server; keep it one. */
export const FONEPAY_PROTECTIONS: readonly Fact[] = [
  { glyph: "lock-closed", text: "With AES-256, separately for each hostel.", title: "Encrypted" },
  { glyph: "eye-off", text: "No screen shows them, not even to our team.", title: "Never shown again" },
  { glyph: "keypad", text: "And every admin of the hostel is told.", title: "PIN needed to change" },
];

/** The server keeps base64 alone; the bank's form asks for a `.pem` file. */
export function publicKeyPem(base64: string) {
  const lines = base64.replace(/\s/g, "").match(/.{1,64}/g) ?? [];

  return ["-----BEGIN PUBLIC KEY-----", ...lines, "-----END PUBLIC KEY-----", ""].join("\n");
}

/** Another of the owner's branches whose own Fonepay is taking payments. */
export type FonepaySource = { id: string; merchantCode: string | null; name: string; usedBy: string[] };

/** One Fonepay used by several branches: whose this one uses, whose it could, who uses this one's. */
export type FonepaySharing = {
  from: { id: string; name: string } | null;
  sources: FonepaySource[];
  usedBy: string[];
};

/** Tells one branch's Fonepay from another's, and says who is already on it. */
export function fonepaySourceLine(source: FonepaySource) {
  return [
    source.merchantCode ? `Fonepay ID ${source.merchantCode}` : null,
    source.usedBy.length > 0 ? `Also used by ${source.usedBy.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What picking a branch does, said before the PIN. */
export function fonepayShareWarning(source: FonepaySource, replacesOwn: boolean) {
  return (
    `Online rent for this branch will go to the same bank account as ${source.name}.` +
    (replacesOwn ? " This branch's own key and bank login will be deleted." : "")
  );
}

type Stored = { configured: boolean } | null;

/**
 * Which of the bank's steps are done. `live` is the server's word, not ours. A key
 * and login for the other product do not count towards the `type` being set up.
 */
export function fonepayProgress(
  config: {
    merchantCode: string | null;
    password: Stored;
    payable: boolean;
    publicKey: string | null;
    secret: { configured: boolean };
    username: Stored;
  },
  type = fonepayType(config),
) {
  const stored = fonepayType(config);
  const same = stored === null || stored === type;
  const key = config.secret.configured && same;
  const login = same && Boolean(config.merchantCode && config.username?.configured && config.password?.configured);

  return { key, live: config.payable, login, ready: key && login };
}

/** The two key files sit side by side, so the wrong one gets pasted. Null when it looks right. */
export function keyPasteProblem(raw: string) {
  return /PUBLIC KEY/.test(raw) ? "That is the public key. Paste the private key." : null;
}

/** Far above any secret key and far below an RSA key. The server's `FonepaySecretMax`. */
export const FONEPAY_SECRET_MAX = 512;

/** The bank sends a link, so the link is what gets pasted. Null when it looks like a key. */
export function secretKeyProblem(raw: string) {
  const key = raw.trim();

  if (key.includes("://")) return "That is the link, not the key. Open the link and paste the key it shows.";
  if (key.includes("-----BEGIN") || key.length > FONEPAY_SECRET_MAX) return "That is a key file, not the bank's secret key.";
  if (/\s/.test(key)) return "There is a space or a line break in it. Copy only the secret key.";

  return null;
}

/** Said before a stored key is replaced: a bank's secret key cannot be fetched again. */
export function fonepayReplaceWarning(stored: FonepayType | null, next: FonepayType) {
  if (stored === "DYNAMIC_QR") {
    return "This deletes the secret key your bank gave you. To use it again you need a new one from the bank.";
  }

  if (stored && next === "DYNAMIC_QR") {
    return "This deletes your Checkout by Fonepay key and login. To go back, your bank must register a new key.";
  }

  return stored
    ? "Only do this if your bank asked for a new key. Online payment stays off until the bank registers the new one."
    : null;
}

export function fonepayRemoveWarning(stored: FonepayType | null) {
  return `Deletes the key and the bank login. To use Fonepay again, ${
    stored === "DYNAMIC_QR" ? "you need a new secret key from the bank" : "the bank must register a new key"
  }.`;
}
