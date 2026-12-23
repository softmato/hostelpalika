import { fromBase64, sealArchive, utf8Encode } from "@hostel/shared/backup/sealed-archive";
import nacl from "tweetnacl";
import { describe, expect, it } from "vitest";

import { fingerprintOf, keyFromKit, makeKit, openBackup } from "./backup-kit";

const sha512 = (bytes: Uint8Array) => Array.from(nacl.hash(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

describe("backup kit in the browser", () => {
  it("gets the same key back from the written code", () => {
    const kit = makeKit();
    const key = keyFromKit(kit.code);

    expect(key && fingerprintOf(key)).toBe(kit.fingerprint);
    expect(keyFromKit(kit.code.replace(/^./, (first) => (first === "2" ? "3" : "2")))).toBeNull();
  });

  it("opens our own file, and refuses a changed one, another hostel's, or the wrong key", () => {
    const kit = makeKit();
    const archive = { chunks: [], counts: { residents: 2 }, hostelId: "h1" };
    const bytes = sealArchive(nacl, utf8Encode(JSON.stringify(archive)), fromBase64(kit.publicKey), {
      createdAt: "2026-12-23T00:00:00.000Z",
      hostelId: "h1",
    });
    const good = { hostelId: "h1", sha512: sha512(bytes) };

    expect(openBackup(bytes, good, kit.secretKey).counts.residents).toBe(2);
    expect(() => openBackup(bytes, { ...good, sha512: "00" }, kit.secretKey)).toThrow(/changed/);
    expect(() => openBackup(bytes, { ...good, hostelId: "h2" }, kit.secretKey)).toThrow(/another hostel/);
    expect(() => openBackup(bytes, good, makeKit().secretKey)).toThrow();
  });
});
