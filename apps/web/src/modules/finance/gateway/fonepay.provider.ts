import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
  sign,
} from "node:crypto";

import { FinanceServiceError } from "@/modules/finance/finance.errors";
import {
  type BankApp,
  type GatewayCredentials,
  type GatewayProvider,
  type PaymentIntent,
  type PaymentIntentRequest,
  ProviderNumberTakenError,
  type VerificationResult,
} from "@/modules/finance/gateway/provider.types";

/**
 * Checkout by Fonepay: a signed dynamic QR the resident pays from any banking app
 * or wallet, then a status lookup over our own authenticated connection.
 *
 * Ported from Softmato's adapter (packages/payment-core/providers/fonepay), built
 * from the bank's Checkout Intent Flow v1.10 and paid for real on production (NPR
 * 1, trace 1296830344, 2026-09-21). The Go server's `gateway/fonepay.go` is the
 * same adapter; keep them in step. What was learned on the wire:
 *
 * - every body is signed: base64 RSA-SHA256 (PKCS#1 v1.5) over the exact bytes
 *   sent, so the body is serialised once and that one string is signed and sent;
 * - the login's `accessToken` already carries `Bearer ` and is sent as-is;
 * - ask for `DYNAMIC_QR`, not the documented `INTENT_QR`, which bank apps refuse;
 * - the QR call answers 202, and a fresh, unscanned QR's status is `timeout` —
 *   nobody has paid yet, never "can no longer be paid";
 * - Fonepay's WebSocket is unsigned, late and single-delivery, so it settles
 *   nothing: the status API is the only authority, and the page polls it.
 *
 * Some banks issue Fonepay's other product, **Dynamic QR**, instead: one secret key
 * from the bank, no key pair, no login call. It is at the end of this file (Go:
 * `gateway/fonepaysecret.go`). Which one a hostel has is read off its key: a
 * Checkout key is always an RSA private key, and the bank's secret key never is.
 */

const HOSTS = {
  live: "https://thirdparty-merchantapi.fonepay.com/api/merchant/third-party/v2",
  sandbox:
    "https://dev-external-gateway-new.fonepay.com/merchantThirdparty/api/merchant/third-party/v2",
} as const;

const SECRET_HOSTS = {
  live: "https://merchantapi.fonepay.com/api/merchant/merchantDetailsForThirdParty",
  sandbox: "https://uat-new-merchant-api.fonepay.com/api/merchant/merchantDetailsForThirdParty",
} as const;

const SECRET_QR_PATH = "/thirdPartyDynamicQrDownload";

const REQUEST_TIMEOUT_MS = 10_000;
/** The intent service's default window, which Go applies to a Fonepay attempt. */
const INTENT_TTL_MS = 15 * 60_000;
const TOKEN_MARGIN_MS = 60_000;
/** Fonepay's bill field inside the QR holds 25 characters. */
const BILL_MAX = 25;
export const FONEPAY_MIN_KEY_BITS = 2048;

/** Test seam: the Go side's `BaseURL`. */
let baseOverride: string | null = null;

export function setFonepayBaseUrl(url: string | null): void {
  baseOverride = url;
  tokens.clear();
}

function baseUrl(credentials: GatewayCredentials): string {
  return baseOverride ?? (credentials.sandbox ? HOSTS.sandbox : HOSTS.live);
}

/**
 * The attempt's `referenceLabel`: unique per transaction, alphanumeric, at most
 * 30 characters (Fonepay's rules). Derived from our per-attempt reference, whose
 * hyphens Fonepay refuses, so the status lookup can rebuild it from the intent.
 */
export function fonepayLabel(reference: string): string {
  return (
    "HP" +
    createHash("sha256")
      .update(`hostelpalika:fonepay:${reference}`)
      .digest("hex")
      .slice(0, 22)
  );
}

/**
 * Reads a key pasted as PEM (PKCS#8 or PKCS#1) or as Fonepay's own shape (base64
 * PKCS#8 DER, no armour). Literal `\n` pairs are how a multi-line value survives a
 * form or a hosting dashboard.
 */
export function parseFonepayKey(raw: string): KeyObject {
  const body = raw.replace(/-----[^-]+-----|\\n|\s/g, "");
  const der = Buffer.from(body, "base64");

  if (!body || der.length === 0) {
    throw new Error("the private key is not base64 or PEM");
  }

  let key: KeyObject;

  try {
    key = createPrivateKey({ format: "der", key: der, type: "pkcs8" });
  } catch {
    try {
      key = createPrivateKey({ format: "der", key: der, type: "pkcs1" });
    } catch {
      throw new Error("the private key could not be read as PKCS#8 or PKCS#1 RSA");
    }
  }

  if (key.asymmetricKeyType !== "rsa") {
    throw new Error("the private key is not an RSA key");
  }

  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;

  if (bits < FONEPAY_MIN_KEY_BITS) {
    throw new Error(
      `the private key is ${bits} bits; Fonepay needs at least ${FONEPAY_MIN_KEY_BITS}`,
    );
  }

  return key;
}

/** What we store (base64 PKCS#8, Fonepay's shape) and what the bank needs (base64 SPKI). */
export function fonepayKeyStrings(key: KeyObject): { privateKey: string; publicKey: string } {
  return {
    privateKey: key.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicKey: createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64"),
  };
}

/** A fresh RSA-2048 pair made on the server; the private half never leaves it. */
export function generateFonepayKey(): { privateKey: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: FONEPAY_MIN_KEY_BITS });

  return fonepayKeyStrings(privateKey);
}

/** Keyed by a digest of the credentials, never the credentials themselves. */
const tokens = new Map<string, { expiresAt: number; value: string }>();

function tokenKey(credentials: GatewayCredentials): string {
  return createHash("sha256")
    .update(
      [baseUrl(credentials), credentials.username, credentials.password, credentials.secret].join(
        "\u0000",
      ),
    )
    .digest("hex");
}

type Reply = { body: Record<string, unknown> | null; raw: string; status: number };

/** Posts `body`, signed when there is a key (Dynamic QR signs inside the body). */
async function send(
  base: string,
  method: "GET" | "POST",
  path: string,
  body: unknown,
  key: KeyObject | null,
  headers: Record<string, string>,
): Promise<Reply> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  let response: Response;

  try {
    response = await fetch(`${base}${path}`, {
      headers: {
        Accept: "application/json",
        ...(payload === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              ...(key ? { signature: sign("sha256", Buffer.from(payload), key).toString("base64") } : {}),
            }),
        ...headers,
      },
      method,
      ...(payload === undefined ? {} : { body: payload }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    console.warn("fonepay unreachable", { error: String(error), path });

    throw new FinanceServiceError(
      "Could not reach Fonepay. Please try again in a moment.",
      "GATEWAY_UNREACHABLE",
    );
  }

  const raw = (await response.text()).slice(0, 1 << 20);
  let parsed: Record<string, unknown> | null = null;

  try {
    const value: unknown = JSON.parse(raw);
    parsed = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }

  return { body: parsed, raw, status: response.status };
}

/** A resident-safe error. What Fonepay said is logged, and never for the login. */
function reject(path: string, reply: Reply): FinanceServiceError {
  console.warn("fonepay rejected a request", {
    path,
    status: reply.status,
    ...(path === "/login" ? {} : { body: reply.raw.slice(0, 300) }),
  });

  if (reply.status >= 500 || reply.status === 0) {
    return new FinanceServiceError("Fonepay is unavailable right now.", "GATEWAY_UNREACHABLE");
  }

  // How a used number is refused: Checkout answers 409. Dynamic QR's document does
  // not say, so any refusal of a QR it does not name counts as one. A wrong key or
  // login is never tried again.
  const taken =
    (path === "/generate-intent-qr" && reply.status === 409) ||
    (path === SECRET_QR_PATH && !secretRefusal(reply));

  return new (taken ? ProviderNumberTakenError : FinanceServiceError)(
    "Fonepay refused the request. The hostel's Fonepay setup needs checking.",
    "GATEWAY_VERIFICATION_FAILED",
  );
}

async function login(credentials: GatewayCredentials, key: KeyObject): Promise<string> {
  const cacheKey = tokenKey(credentials);
  const cached = tokens.get(cacheKey);

  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const username = credentials.username ?? "";
  const password = credentials.password ?? "";
  const reply = await send(baseUrl(credentials), "POST", "/login", { username, password }, key, {
    Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
  });

  if (reply.status < 200 || reply.status > 299 || !reply.body) {
    throw reject("/login", reply);
  }

  const token = typeof reply.body.accessToken === "string" ? reply.body.accessToken : "";

  if (!token) {
    throw reject("/login", { ...reply, status: 502 });
  }

  const expiresIn = Number(reply.body.expiresIn ?? 0);

  // No expiry given means no caching: the next call logs in again.
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    const now = Date.now();

    for (const [entry, value] of tokens) {
      if (now >= value.expiresAt) {
        tokens.delete(entry);
      }
    }

    tokens.set(cacheKey, { expiresAt: now + expiresIn * 1000 - TOKEN_MARGIN_MS, value: token });
  }

  return token;
}

function assertComplete(credentials: GatewayCredentials): void {
  if (!credentials.username || !credentials.password || !credentials.merchantCode || !credentials.secret) {
    throw new FinanceServiceError(
      "This hostel's Fonepay setup is incomplete. Re-enter it in payment setup.",
      "GATEWAY_NOT_CONFIGURED",
    );
  }
}

function keyOf(credentials: GatewayCredentials): KeyObject {
  assertComplete(credentials);

  try {
    return parseFonepayKey(credentials.secret);
  } catch {
    throw new FinanceServiceError(
      "This hostel's Fonepay private key is unreadable. Re-enter it in payment setup.",
      "GATEWAY_NOT_CONFIGURED",
    );
  }
}

/**
 * An authorised call. A 401 is retried once after a fresh login: a token can die
 * before its `expiresIn`, and a resident's payment should not fail because ours did.
 */
async function call(
  credentials: GatewayCredentials,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const key = keyOf(credentials);
  let reply: Reply | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await login(credentials, key);

    reply = await send(baseUrl(credentials), method, path, body, key, { Authorization: token, ...headers });

    if (reply.status !== 401) {
      break;
    }

    tokens.delete(tokenKey(credentials));
  }

  if (!reply || reply.status < 200 || reply.status > 299 || !reply.body) {
    throw reject(path, reply ?? { body: null, raw: "", status: 0 });
  }

  return reply.body;
}

/** Payment setup's "Check connection": do these details get in? Pays nothing. */
export async function testFonepayLogin(credentials: GatewayCredentials): Promise<void> {
  if (isDynamicQr(credentials)) {
    return testSecret(credentials);
  }

  let key: KeyObject;

  try {
    key = parseFonepayKey(credentials.secret);
  } catch {
    throw new FinanceServiceError("The Fonepay private key is unreadable.", "GATEWAY_NOT_CONFIGURED");
  }

  tokens.delete(tokenKey(credentials));

  try {
    await login(credentials, key);
  } catch (error) {
    if (error instanceof FinanceServiceError && error.errorCode === "GATEWAY_VERIFICATION_FAILED") {
      throw new FinanceServiceError(
        "Fonepay refused the login. Check the username and password, and ask your bank to confirm it has registered this hostel's public key.",
        "GATEWAY_VERIFICATION_FAILED",
      );
    }

    throw error;
  }
}

const INTENT_SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([\w./-]*)$/;
const ANDROID_PACKAGE = /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/;
/** These links reach an href on the web: a scheme a browser would run is dropped. */
const BLOCKED_SCHEMES = new Set([
  "about",
  "blob",
  "data",
  "file",
  "http",
  "https",
  "intent",
  "javascript",
  "vbscript",
]);

/**
 * The bank list as buttons. The deep link is the doc's
 * `<scheme>://payment/?qrPayload=<qr>`. On Android a plain link opens nothing (the
 * scheme is lowercased on the way and Android matches it case-sensitively), so a
 * bank with a plain scheme and package also gets an `intent:` URL pinned to its
 * package, which no other app can answer. Icons are kept only when https.
 */
export function fonepayBankApps(reply: Record<string, unknown>, payload: string): BankApp[] {
  const list = Array.isArray(reply.bankDetails) ? (reply.bankDetails as unknown[]) : [];
  const query = `/?qrPayload=${encodeURIComponent(payload)}`;
  const apps: BankApp[] = [];

  for (const item of list) {
    const bank = (item ?? {}) as Record<string, unknown>;
    const name = typeof bank.bankName === "string" ? bank.bankName.trim() : "";
    const scheme = typeof bank.intentScheme === "string" ? bank.intentScheme : "";

    if (!name || !scheme) {
      continue;
    }

    const base = scheme.replace(/\/+$/, "");
    const parts = INTENT_SCHEME.exec(base);

    if (!parts || BLOCKED_SCHEMES.has(parts[1].toLowerCase())) {
      continue;
    }

    const pkg = typeof bank.packageName === "string" ? bank.packageName : "";
    const icon = typeof bank.bankIcon === "string" ? bank.bankIcon : "";

    apps.push({
      deeplink: `${base}${query}`,
      icon: icon.startsWith("https://") ? icon : null,
      intent: ANDROID_PACKAGE.test(pkg)
        ? `intent://${parts[2]}${query}#Intent;scheme=${parts[1]};package=${pkg};end`
        : null,
      name,
    });
  }

  return apps;
}

/** Rupees, floored; -1 when unreadable, so it can never equal an attempt's amount. */
function amountOf(raw: unknown): number {
  const value =
    typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;

  return Number.isFinite(value) ? Math.floor(value) : -1;
}

export const fonepayProvider: GatewayProvider = {
  name: "FONEPAY",

  async createIntent(request: PaymentIntentRequest): Promise<PaymentIntent> {
    const label = fonepayLabel(request.reference);

    if (isDynamicQr(request.credentials)) {
      const reply = await secretQr(request.credentials, request.amount, label, request.reference);

      if (!isOk(reply)) {
        throw reject(SECRET_QR_PATH, reply);
      }

      const payload = qrOf(reply);

      if (!payload) {
        throw new FinanceServiceError("Fonepay did not return a QR code.", "GATEWAY_UNREACHABLE");
      }

      // This product has no bank list: a phone saves the QR and opens it in its bank app.
      return {
        expiresAt: new Date(Date.now() + INTENT_TTL_MS),
        handoff: { kind: "QR", payload },
        providerRef: label,
        qr: { banks: [], payload },
      };
    }

    const body = await call(request.credentials, "POST", "/generate-intent-qr", {
      amount: request.amount,
      billId: request.reference.slice(0, BILL_MAX),
      terminalId: request.credentials.merchantCode,
      paymentMode: "QR",
      referenceLabel: label,
      qrType: "DYNAMIC_QR",
    });
    const payload = typeof body.qrMessage === "string" ? body.qrMessage : "";

    if (!payload) {
      throw new FinanceServiceError("Fonepay did not return a QR code.", "GATEWAY_UNREACHABLE");
    }

    // Display only: without the list a phone still has the QR.
    const banks = await call(request.credentials, "GET", "/banks/list", undefined, {
      paymentMode: "INTENT",
    })
      .then((list) => fonepayBankApps(list, payload))
      .catch((): BankApp[] => []);

    return {
      expiresAt: new Date(Date.now() + INTENT_TTL_MS),
      handoff: { kind: "QR", payload },
      providerRef: label,
      qr: { banks, payload },
    };
  },

  /** Fonepay sends no server callback; its only push is the browser's unsigned socket. */
  parseWebhook() {
    return null;
  },

  reference() {
    return null;
  },

  async verify(attempt, credentials): Promise<VerificationResult> {
    if (isDynamicQr(credentials)) {
      return verifySecret(attempt, credentials);
    }

    const label = fonepayLabel(attempt.reference);
    const body = await call(credentials, "POST", "/thirdPartyDynamicQrGetStatus", {
      terminalId: credentials.merchantCode,
      referenceLabel: label,
    });
    const raw = String(body.paymentStatus ?? "").trim().toLowerCase();
    // An answer we do not recognise neither settles nor closes.
    const status: VerificationResult["status"] =
      raw === "success" ? "SUCCESS" : raw === "failed" ? "FAILED" : "PENDING";
    const trace = body.fonepayTraceId == null ? "" : String(body.fonepayTraceId).trim();

    return {
      // What was paid, not what we asked: a disagreement is what the exact-amount
      // rule exists to catch. Only SUCCESS settles, so an unpaid QR's echo is harmless.
      amount: amountOf(body.totalTransactionAmount),
      providerTxnId: trace || label,
      status,
    };
  },
};

// ---- Dynamic QR: Fonepay's secret key product ----
//
// Built from Fonepay's "Dynamic QR API Documentation" v1.1; the tests hold its
// worked examples. Every request carries the username, the password and an
// HMAC-SHA512 of its own fields.

function isDynamicQr(credentials: GatewayCredentials): boolean {
  try {
    parseFonepayKey(credentials.secret);

    return false;
  } catch {
    return true;
  }
}

/** `dataValidation`: the values joined by commas, exactly as sent. */
export function fonepayHmac(secret: string, ...values: string[]): string {
  return createHmac("sha512", secret).update(values.join(",")).digest("hex");
}

async function postSecret(
  credentials: GatewayCredentials,
  path: string,
  fields: Record<string, string>,
): Promise<Reply> {
  assertComplete(credentials);

  return send(
    baseOverride ?? (credentials.sandbox ? SECRET_HOSTS.sandbox : SECRET_HOSTS.live),
    "POST",
    path,
    { ...fields, username: credentials.username, password: credentials.password },
    null,
    {},
  );
}

const isOk = (reply: Reply) => reply.status >= 200 && reply.status <= 299 && reply.body !== null;

const qrOf = (reply: Reply) => (typeof reply.body?.qrMessage === "string" ? reply.body.qrMessage : "");

/**
 * Asks for one QR. `prn` is Fonepay's unique product number (25 characters at
 * most); `remark` is what the payer's bank prints, letters and digits only.
 */
async function secretQr(
  credentials: GatewayCredentials,
  rupees: number,
  prn: string,
  remark: string,
): Promise<Reply> {
  const amount = String(rupees);
  const remarks1 = (remark.replace(/[^A-Za-z0-9]+/g, "") || prn).slice(0, BILL_MAX);
  const remarks2 = "HostelPalika";
  const merchantCode = credentials.merchantCode ?? "";

  return postSecret(credentials, SECRET_QR_PATH, {
    amount,
    remarks1,
    remarks2,
    prn,
    merchantCode,
    dataValidation: fonepayHmac(credentials.secret, amount, prn, merchantCode, remarks1, remarks2),
  });
}

async function verifySecret(
  attempt: Parameters<GatewayProvider["verify"]>[0],
  credentials: GatewayCredentials,
): Promise<VerificationResult> {
  const path = "/thirdPartyDynamicQrGetStatus";
  const label = fonepayLabel(attempt.reference);
  const merchantCode = credentials.merchantCode ?? "";
  const reply = await postSecret(credentials, path, {
    prn: label,
    merchantCode,
    dataValidation: fonepayHmac(credentials.secret, label, merchantCode),
  });

  if (!isOk(reply)) {
    throw reject(path, reply);
  }

  const body = reply.body ?? {};
  const prn = String(body.prn ?? "");
  // Only "success" is acted on, and only for this payment's number. Fonepay's own
  // example of a payment still pending says "failed", and closing an attempt
  // somebody is about to pay would lose it; an unpaid one expires by itself.
  const paid =
    String(body.paymentStatus ?? "").trim().toLowerCase() === "success" &&
    (!prn || prn.toLowerCase() === label.toLowerCase());
  const trace = body.fonepayTraceId == null ? "" : String(body.fonepayTraceId).trim();

  return {
    // The documented answer has no amount. The QR carries the amount we signed and
    // is paid whole or not at all, so success on this number is that amount; when
    // Fonepay does send one, it is compared.
    amount: body.totalTransactionAmount == null ? attempt.amount : amountOf(body.totalTransactionAmount),
    providerTxnId: trace || label,
    status: paid ? "SUCCESS" : "PENDING",
  };
}

/**
 * There is no login to try, so this asks for a NPR 1 QR that is shown to nobody:
 * Fonepay makes one only when the merchant code, the key and the login are all
 * right, and says which is wrong when not.
 */
async function testSecret(credentials: GatewayCredentials): Promise<void> {
  const reply = await secretQr(credentials, 1, fonepayLabel(`check:${randomUUID()}`), "Connection check");

  if (isOk(reply) && qrOf(reply)) {
    return;
  }

  const refused = reject(SECRET_QR_PATH, reply);

  if (refused.errorCode !== "GATEWAY_VERIFICATION_FAILED") {
    throw refused;
  }

  throw new FinanceServiceError(
    secretRefusal(reply) ??
      "Fonepay refused these details. Check the merchant code, secret key, username and password with your bank.",
    "GATEWAY_VERIFICATION_FAILED",
  );
}

/** Which detail Fonepay refused, in the owner's words; null when it names none. */
function secretRefusal(reply: Reply): string | null {
  const said = String(reply.body?.message ?? "").toLowerCase();

  if (said.includes("merchant")) {
    return "Fonepay does not know this merchant code. If your bank sent a merchant ID and a terminal ID, try the other one.";
  }

  if (said.includes("user") || said.includes("password")) {
    return "Fonepay refused the username or password. Check them with your bank.";
  }

  if (said.includes("validation")) {
    return "Fonepay says the secret key does not match this merchant code. Check both with your bank.";
  }

  return null;
}
