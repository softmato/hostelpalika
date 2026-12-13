import type { GlyphName } from "../constants/glyphs";

/**
 * Fonepay setup, shared by the web page and the app screen: the steps, the words
 * and the key file, so the two can never tell an owner different things.
 *
 * The order is the bank's, not ours. A hostel sends its bank the application
 * form, a photo of its business QR and a public key, and only then does the bank
 * issue a terminal ID, a username and a password. So the key is made first, and
 * the login is entered last.
 */

/** Without the extension; both clients save it as `.pem`. */
export const FONEPAY_KEY_FILE = "fonepay-public-key";

/** What a bank asks for to register a hostel as a Fonepay merchant. */
export const FONEPAY_MERCHANT_DOCUMENTS = [
  "PAN or VAT certificate",
  "Owner's citizenship",
  "Passport-size photo",
  "Bank account details",
  "Bank's filled form",
] as const;

type Fact = { glyph: GlyphName; text: string; title: string };

/** What changes once it is on. Each line is something the server does; keep it so. */
export const FONEPAY_BENEFITS: readonly Fact[] = [
  { glyph: "qr-code", text: "Residents scan or tap, from any bank app.", title: "Rent paid in seconds" },
  { glyph: "business", text: "Fonepay pays your bank. We never hold it.", title: "Money goes to your account" },
  { glyph: "bell-ring", text: "So do the resident, and the wardens and guardian allowed to see fees.", title: "You know at once" },
  { glyph: "checkmark-done", text: "Bill, receipt and accounts. No screenshot to check.", title: "Everything updates itself" },
];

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

type Stored = { configured: boolean } | null;

/** Which of the bank's steps are done. `live` is the server's word, not ours. */
export function fonepayProgress(config: {
  merchantCode: string | null;
  password: Stored;
  payable: boolean;
  secret: { configured: boolean };
  username: Stored;
}) {
  const key = config.secret.configured;
  const login = Boolean(config.merchantCode && config.username?.configured && config.password?.configured);

  return { key, live: config.payable, login, ready: key && login };
}

/** The two key files sit side by side, so the wrong one gets pasted. Null when it looks right. */
export function keyPasteProblem(raw: string) {
  return /PUBLIC KEY/.test(raw) ? "That is the public key. Paste the private key." : null;
}
