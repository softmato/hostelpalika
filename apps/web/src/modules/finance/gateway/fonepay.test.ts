/**
 * Checkout by Fonepay (plan item 6.8). The Go server's `fonepay_test.go` covers
 * the same ground; the two adapters must agree.
 *
 * The signature is checked with the public key against the exact bytes sent,
 * because a body re-serialised after signing is how Fonepay's 401 "Invalid
 * signature" happens. The status table's interesting entries are the ones that
 * look like money and must not settle: `timeout` (an unscanned QR) and anything
 * Fonepay adds later.
 */
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  fonepayBankApps,
  fonepayHmac,
  fonepayLabel,
  fonepayProvider,
  generateFonepayKey,
  parseFonepayKey,
  setFonepayBaseUrl,
  testFonepayLogin,
} from "./fonepay.provider";
import { type GatewayCredentials, ProviderNumberTakenError } from "./provider.types";

const pair = generateFonepayKey();
const publicKey = createPublicKey({
  format: "der",
  key: Buffer.from(pair.publicKey, "base64"),
  type: "spki",
});

const credentials: GatewayCredentials = {
  merchantCode: "2222040021755313",
  password: "pa55",
  provider: "FONEPAY",
  sandbox: false,
  secret: pair.privateKey,
  username: "merchant",
  webhookSecret: pair.privateKey,
};

const request = {
  amount: 12000,
  attempt: 3,
  callbackUrl: "https://hostelpalika.test/api/v1/webhooks/fonepay",
  credentials,
  failureUrl: "https://hostelpalika.test/resident/payments/checkout/ELH-0Q2K-7-3?outcome=failed",
  invoiceId: "64f0f0f0f0f0f0f0f0f0f0c1",
  reference: "ELH-0Q2K-7-3",
  referenceCode: "ELH-0Q2K-7",
  returnUrl: "https://hostelpalika.test/resident/payments/checkout/ELH-0Q2K-7-3",
};

type Call = { body?: string; headers: Record<string, string>; path: string };

let calls: Call[];
let statusBody: unknown;
let expireNext: boolean;

function reply(status: number, body: unknown) {
  return Promise.resolve({ status, text: () => Promise.resolve(JSON.stringify(body)) });
}

function fakeFonepay(url: string, init: { body?: string; headers: Record<string, string> }) {
  const path = url.replace("https://fonepay.test", "");
  calls.push({ body: init.body, headers: init.headers, path });

  if (init.body) {
    const ok = verify(
      "sha256",
      Buffer.from(init.body),
      publicKey,
      Buffer.from(init.headers.signature ?? "", "base64"),
    );

    if (!ok) {
      return reply(401, { error: "Invalid signature" });
    }
  }

  if (path === "/login") {
    const basic = `Basic ${Buffer.from("merchant:pa55").toString("base64")}`;

    return init.headers.Authorization === basic
      ? reply(200, { accessToken: "Bearer tok", expiresIn: 3600 })
      : reply(401, { error: "bad login" });
  }

  if (init.headers.Authorization !== "Bearer tok" || expireNext) {
    expireNext = false;

    return reply(401, {});
  }

  if (path === "/generate-intent-qr") {
    return reply(202, { qrMessage: "000201010212QR", websocketId: "ws://x" });
  }

  if (path === "/banks/list") {
    return reply(200, {
      bankDetails: [
        {
          bankIcon: "https://x/i.png",
          bankName: "Everest Bank",
          intentScheme: "EVBLNPKA://payment/",
          packageName: "com.everestbank.mobile",
        },
        { bankName: "Evil", intentScheme: "javascript://payment" },
      ],
    });
  }

  return reply(200, statusBody);
}

beforeEach(() => {
  calls = [];
  expireNext = false;
  setFonepayBaseUrl("https://fonepay.test");
  vi.stubGlobal("fetch", vi.fn(fakeFonepay));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  setFonepayBaseUrl(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fonepayProvider.createIntent", () => {
  it("asks for a signed DYNAMIC_QR and shares one login with the bank list", async () => {
    const intent = await fonepayProvider.createIntent(request);

    expect(intent.handoff).toEqual({ kind: "QR", payload: "000201010212QR" });
    expect(intent.providerRef).toBe(fonepayLabel("ELH-0Q2K-7-3"));
    expect(intent.qr?.banks.map((bank) => bank.name)).toEqual(["Everest Bank"]);

    const qr = calls.find((call) => call.path === "/generate-intent-qr");
    expect(JSON.parse(qr?.body ?? "{}")).toEqual({
      amount: 12000,
      billId: "ELH-0Q2K-7-3",
      paymentMode: "QR",
      qrType: "DYNAMIC_QR",
      referenceLabel: fonepayLabel("ELH-0Q2K-7-3"),
      terminalId: "2222040021755313",
    });
    expect(calls.filter((call) => call.path === "/login")).toHaveLength(1);
  });
});

describe("fonepayProvider.verify", () => {
  const attempt = { amount: 12000, providerTxnId: null, reference: "ELH-0Q2K-7-3" };

  it.each([
    [{ fonepayTraceId: 1296830344, paymentStatus: "success", totalTransactionAmount: "12000.00" }, "SUCCESS", 12000, "1296830344"],
    [{ paymentMessage: "Data not found.", paymentStatus: "timeout", totalTransactionAmount: "12000" }, "PENDING", 12000, null],
    [{ paymentStatus: "failed", totalTransactionAmount: 12000 }, "FAILED", 12000, null],
    [{ paymentStatus: "something new" }, "PENDING", -1, null],
    [{ paymentStatus: "success", totalTransactionAmount: "11999.50" }, "SUCCESS", 11999, null],
  ])("maps %j", async (body, status, amount, trace) => {
    statusBody = body;

    const result = await fonepayProvider.verify(attempt, credentials);

    expect(result).toEqual({
      amount,
      providerTxnId: trace ?? fonepayLabel("ELH-0Q2K-7-3"),
      status,
    });
  });

  it("logs in again once when the token dies early", async () => {
    statusBody = { paymentStatus: "pending", totalTransactionAmount: "1" };
    await fonepayProvider.verify(attempt, credentials);
    expireNext = true;

    await expect(fonepayProvider.verify(attempt, credentials)).resolves.toMatchObject({
      status: "PENDING",
    });
    expect(calls.filter((call) => call.path === "/login").length).toBeGreaterThanOrEqual(2);
  });

  it("refuses incomplete credentials before calling anyone", async () => {
    await expect(
      fonepayProvider.verify(attempt, { ...credentials, username: "" }),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_NOT_CONFIGURED" });
    expect(calls).toHaveLength(0);
  });
});

describe("testFonepayLogin", () => {
  it("names what to check and never echoes the password", async () => {
    const error = await testFonepayLogin({ ...credentials, password: "wrong-pass" }).catch(
      (caught: Error) => caught,
    );

    expect(error).toMatchObject({ errorCode: "GATEWAY_VERIFICATION_FAILED" });
    expect((error as Error).message).toContain("public key");
    expect((error as Error).message).not.toContain("wrong-pass");
  });
});

describe("fonepayBankApps", () => {
  it("builds Android intent URLs and drops unsafe schemes and relative icons", () => {
    const apps = fonepayBankApps(
      {
        bankDetails: [
          { bankIcon: "https://x/i.png", bankName: "Everest Bank", intentScheme: "EVBLNPKA://payment/", packageName: "com.everestbank.mobile" },
          { bankIcon: "/rel.png", bankName: "Rel", intentScheme: "REL://p", packageName: "bad pkg!" },
          { bankName: "Evil", intentScheme: "javascript://payment" },
          { bankName: "Spaces", intentScheme: "bad scheme" },
          { bankName: "", intentScheme: "X://p" },
        ],
      },
      "00 0&=",
    );

    expect(apps).toEqual([
      {
        deeplink: "EVBLNPKA://payment/?qrPayload=00%200%26%3D",
        icon: "https://x/i.png",
        intent: "intent://payment/?qrPayload=00%200%26%3D#Intent;scheme=EVBLNPKA;package=com.everestbank.mobile;end",
        name: "Everest Bank",
      },
      { deeplink: "REL://p/?qrPayload=00%200%26%3D", icon: null, intent: null, name: "Rel" },
    ]);
  });
});

describe("parseFonepayKey", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

  it.each([
    ["pkcs8 pem", privateKey.export({ format: "pem", type: "pkcs8" }).toString()],
    ["pkcs1 pem", privateKey.export({ format: "pem", type: "pkcs1" }).toString()],
    ["fonepay shape", privateKey.export({ format: "der", type: "pkcs8" }).toString("base64")],
    ["escaped newlines", privateKey.export({ format: "pem", type: "pkcs8" }).toString().replace(/\n/g, "\\n")],
  ])("reads %s", (_name, raw) => {
    expect(parseFonepayKey(raw).asymmetricKeyDetails?.modulusLength).toBe(2048);
  });

  it("refuses a short key and garbage", () => {
    const short = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey;

    expect(() => parseFonepayKey(short.export({ format: "pem", type: "pkcs8" }).toString())).toThrow(/2048/);
    expect(() => parseFonepayKey("not a key")).toThrow();
  });
});

describe("fonepayLabel", () => {
  it("is deterministic, per attempt, and inside Fonepay's rules", () => {
    const label = fonepayLabel("ELH-0Q2K-7-1");

    expect(label).toBe(fonepayLabel("ELH-0Q2K-7-1"));
    expect(label).not.toBe(fonepayLabel("ELH-0Q2K-7-2"));
    expect(label).toMatch(/^[A-Za-z0-9]{1,30}$/);
  });
});

/** Fonepay's other product: the bank's one secret key, no key pair, no login call. */
describe("Dynamic QR", () => {
  const secretKey = { ...credentials, merchantCode: "MERCH1", secret: "s3cret", webhookSecret: "s3cret" };
  const attempt = { amount: 12000, providerTxnId: null, reference: "ELH-0Q2K-7-3" };
  const label = fonepayLabel(attempt.reference);
  let sent: { body: Record<string, string>; headers: Record<string, string>; url: string }[];
  let used: Set<string>;

  beforeEach(() => {
    sent = [];
    used = new Set();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: { body: string; headers: Record<string, string> }) => {
        const body = JSON.parse(init.body) as Record<string, string>;
        const qr = url.endsWith("/thirdPartyDynamicQrDownload");
        const refuse = (message: string) => reply(406, { errorCode: 406, message });
        const signed = qr
          ? fonepayHmac("s3cret", body.amount, body.prn, body.merchantCode, body.remarks1, body.remarks2)
          : fonepayHmac("s3cret", body.prn, body.merchantCode);

        sent.push({ body, headers: init.headers, url });

        if (body.merchantCode !== "MERCH1") return refuse("Invalid Merchant Code");
        if (body.username !== "merchant" || body.password !== "pa55") return refuse("Invalid username");
        if (body.dataValidation !== signed) return refuse("Data Validation Failed");
        if (!qr) return reply(200, statusBody);
        if (used.has(body.prn)) return refuse("Duplicate PRN");
        used.add(body.prn);

        return reply(201, { message: "successfull", qrMessage: "000201010212QR", success: true });
      }),
    );
  });

  it("signs as Fonepay's document does", () => {
    expect(fonepayHmac("a7e3512f5032480a83137793cb2021dc", "14", "5d76d323-d1f6", "NBQM", "test1", "test2")).toBe(
      "5ae718032328ae5615fa4694dfbf3ecd13432bd49031e7285a3f8bc122ecbb8e833e83c7a11f895d30f3e8fd1906317aece113675166ae0d804ecf32a8bbdbaf",
    );
    expect(fonepayHmac("fonepay", "50", "check", "fonepay123", "test1", "test2")).toBe(
      "f036eb09c5402a91e1926e904a423e66d041add18423959dad512b6f5fa37f1ea023197f6faae42f84b357914f5ed77723255d108b38c20c058677cfc8ac4204",
    );
  });

  it("makes one QR for the exact amount, with no login and no bank list", async () => {
    const intent = await fonepayProvider.createIntent({ ...request, credentials: secretKey });

    expect(intent).toMatchObject({
      handoff: { kind: "QR", payload: "000201010212QR" },
      providerRef: label,
      qr: { banks: [], payload: "000201010212QR" },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ amount: "12000", prn: label, remarks1: "ELH0Q2K73" });
    expect(label.length).toBeLessThanOrEqual(25);
    expect(sent[0].headers).not.toHaveProperty("signature");
    expect(sent[0].headers).not.toHaveProperty("Authorization");
  });

  it("tells a used number from a wrong login", async () => {
    await fonepayProvider.createIntent({ ...request, credentials: secretKey });

    await expect(
      fonepayProvider.createIntent({ ...request, credentials: secretKey }),
    ).rejects.toBeInstanceOf(ProviderNumberTakenError);
    await expect(
      fonepayProvider.createIntent({ ...request, credentials: { ...secretKey, password: "wrong" } }),
    ).rejects.not.toBeInstanceOf(ProviderNumberTakenError);
  });

  it.each([
    [{ fonepayTraceId: 17404, paymentStatus: "success", prn: label }, "SUCCESS", 12000, "17404"],
    [{ fonepayTraceId: 17404, paymentStatus: "success", totalTransactionAmount: "11000.00" }, "SUCCESS", 11000, "17404"],
    [{ fonepayTraceId: 17404, paymentStatus: "success", prn: "HPother" }, "PENDING", 12000, "17404"],
    // Fonepay's own example of a payment still pending.
    [{ fonepayTraceId: 17420, paymentStatus: "failed", prn: label }, "PENDING", 12000, "17420"],
    [{ paymentStatus: "pending" }, "PENDING", 12000, label],
  ])("maps %j", async (body, status, amount, providerTxnId) => {
    statusBody = body;

    await expect(fonepayProvider.verify(attempt, secretKey)).resolves.toEqual({ amount, providerTxnId, status });
  });

  it("checks the details with a NPR 1 QR and names the wrong one", async () => {
    await expect(testFonepayLogin(secretKey)).resolves.toBeUndefined();
    await expect(testFonepayLogin(secretKey)).resolves.toBeUndefined();
    expect(sent.map((call) => call.body.amount)).toEqual(["1", "1"]);

    await expect(testFonepayLogin({ ...secretKey, merchantCode: "TERM1" })).rejects.toThrow("does not know this merchant code");
    await expect(testFonepayLogin({ ...secretKey, password: "wrong-one" })).rejects.toThrow("username or password");
    await expect(testFonepayLogin({ ...secretKey, secret: "wrong-one" })).rejects.toThrow("secret key does not match");
  });
});
