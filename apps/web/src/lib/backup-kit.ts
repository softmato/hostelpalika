import {
  keyFingerprint,
  keyFromRecoveryCode,
  openArchive,
  readArchiveHeader,
  recoveryCodeFromKey,
  recoveryQrText,
  toBase64,
  utf8Decode,
} from "@hostel/shared/backup/sealed-archive";
import nacl from "tweetnacl";

/**
 * Customer backup in the browser (docs/BACKUP.md) — the web twin of the app's
 * `lib/backup.ts`. The private key is made here and shown once as the recovery
 * kit. Unlike the phone, a browser keeps no copy: a shared computer is no place
 * for it, so restoring on the web always asks for the code.
 */

export type RecoveryKit = { code: string; fingerprint: string; publicKey: string; secretKey: Uint8Array };

export function makeKit(): RecoveryKit {
  const pair = nacl.box.keyPair();

  return {
    code: recoveryCodeFromKey(nacl, pair.secretKey),
    fingerprint: keyFingerprint(nacl, pair.publicKey),
    publicKey: toBase64(pair.publicKey),
    secretKey: pair.secretKey,
  };
}

/** A typed recovery code → the private key, or null when mistyped. */
export const keyFromKit = (code: string) => keyFromRecoveryCode(nacl, code);

export const fingerprintOf = (secretKey: Uint8Array) =>
  keyFingerprint(nacl, nacl.box.keyPair.fromSecretKey(secretKey).publicKey);

export const kitQrText = recoveryQrText;

export type OpenedBackup = {
  chunks: { collection: string; data: string; index: number }[];
  counts: Record<string, number>;
  hostelId: string;
};

/** Checks and opens a backup: the SHA-512 we recorded, then this hostel, then the key. */
export function openBackup(bytes: Uint8Array, expected: { hostelId: string; sha512: string | null }, secretKey: Uint8Array): OpenedBackup {
  const hash = Array.from(nacl.hash(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

  if (!expected.sha512 || hash !== expected.sha512) {
    throw new Error("This file is not the backup we made. It was changed or cut short.");
  }

  if (readArchiveHeader(bytes).header.hostelId !== expected.hostelId) throw new Error("This backup belongs to another hostel.");

  const { plaintext } = openArchive(nacl, bytes, secretKey);
  const archive = JSON.parse(utf8Decode(plaintext)) as OpenedBackup;

  plaintext.fill(0);

  if (archive.hostelId !== expected.hostelId) throw new Error("This backup belongs to another hostel.");

  return archive;
}
