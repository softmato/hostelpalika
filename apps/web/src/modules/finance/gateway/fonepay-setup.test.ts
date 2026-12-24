import { createPublicKey } from "node:crypto";

import {
  fonepayKeyFile,
  fonepayProgress,
  fonepayType,
  keyPasteProblem,
  publicKeyPem,
  secretKeyProblem,
} from "@hostel/shared/utils/fonepay-setup";
import { describe, expect, it } from "vitest";

import { generateFonepayKey } from "./fonepay.provider";

const on = { configured: true };
const off = { configured: false };
const blank = { merchantCode: null, password: off, payable: false, publicKey: null, secret: off, username: off };

describe("Fonepay setup", () => {
  it("wraps the public key we make as a .pem a bank can open", () => {
    const { publicKey } = generateFonepayKey();
    const key = createPublicKey(publicKeyPem(publicKey));

    expect(key.export({ format: "der", type: "spki" }).toString("base64")).toBe(publicKey);
  });

  it("names the key file after its own branch", () => {
    expect(fonepayKeyFile("sunrise-koteshwor")).toBe("fonepay-public-key-sunrise-koteshwor.pem");
    expect(fonepayKeyFile(null)).toBe("fonepay-public-key.pem");
  });

  it("is ready only with the key and the whole bank login", () => {
    expect(fonepayProgress(blank)).toEqual({ key: false, live: false, login: false, ready: false });
    expect(fonepayProgress({ ...blank, secret: on })).toMatchObject({ key: true, ready: false });
    expect(fonepayProgress({ ...blank, merchantCode: "1", secret: on, username: on }).ready).toBe(false);
    expect(fonepayProgress({ ...blank, merchantCode: "1", password: on, secret: on, username: on }).ready).toBe(true);
  });

  it("reads the product off the key, and counts nothing of the other one", () => {
    const dynamic = { ...blank, merchantCode: "1", password: on, secret: on, username: on };
    const checkout = { ...dynamic, publicKey: "MIIB" };

    expect([blank, dynamic, checkout].map(fonepayType)).toEqual([null, "DYNAMIC_QR", "CHECKOUT"]);
    expect(fonepayProgress(dynamic, "DYNAMIC_QR").ready).toBe(true);
    expect(fonepayProgress(dynamic, "CHECKOUT")).toMatchObject({ key: false, login: false, ready: false });
    expect(fonepayProgress(checkout, "DYNAMIC_QR")).toMatchObject({ key: false, login: false, ready: false });
  });

  it("catches the bank's link, a key file or a broken copy pasted as the secret key", () => {
    for (const wrong of ["https://bank.example/s/1", "-----BEGIN PRIVATE KEY-----", "x".repeat(513), "two words"]) {
      expect(secretKeyProblem(wrong)).not.toBeNull();
    }
    expect(secretKeyProblem("  a7e3512f5032480a83137793cb2021dc\n")).toBeNull();
  });

  it("catches the public key pasted as the private one", () => {
    expect(keyPasteProblem("-----BEGIN PUBLIC KEY-----\nMIIB")).not.toBeNull();
    expect(keyPasteProblem("-----BEGIN PRIVATE KEY-----\nMIIE")).toBeNull();
    expect(keyPasteProblem("MIIE")).toBeNull();
  });
});
