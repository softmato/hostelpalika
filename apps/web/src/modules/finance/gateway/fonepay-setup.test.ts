import { createPublicKey } from "node:crypto";

import { fonepayKeyFile, fonepayProgress, keyPasteProblem, publicKeyPem } from "@hostel/shared/utils/fonepay-setup";
import { describe, expect, it } from "vitest";

import { generateFonepayKey } from "./fonepay.provider";

const on = { configured: true };
const off = { configured: false };
const blank = { merchantCode: null, password: off, payable: false, secret: off, username: off };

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

  it("catches the public key pasted as the private one", () => {
    expect(keyPasteProblem("-----BEGIN PUBLIC KEY-----\nMIIB")).not.toBeNull();
    expect(keyPasteProblem("-----BEGIN PRIVATE KEY-----\nMIIE")).toBeNull();
    expect(keyPasteProblem("MIIE")).toBeNull();
  });
});
