import { createHash, randomBytes } from "node:crypto";
import type { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { hostelsOfBrand, nativeBrandAtHost, nativeBrandHere, nativeBrandShowsTo, nativeBrandState } from "@/modules/native-brand/native-brand.service";
import { MoveCodeModel } from "@hostel/db/models/MoveCode";
import { SessionModel } from "@hostel/db/models/Session";
import { UserModel } from "@hostel/db/models/User";

import { AuthServiceError, type GoogleAccount, issueSessionForUser, signInGoogleAccount, verifyGoogleIdToken } from "./auth.service";
import type { ArriveInput, MoveGoogleInput, MoveInput } from "./auth.validation";
import { hasHostelElsewhere } from "./elsewhere";
import { isTemporaryCredentialActive } from "./temporary-credential.service";

/**
 * Moving a signed-in person between our address and their own hostel's without asking for a
 * password (docs/NATIVE_BRANDING.md G1). The address they are going to keeps a secret and
 * sends its hash; the one they are on answers with a code. The code is good once, for a
 * minute, at that one address and only with that secret, so neither a copied link nor one
 * made by somebody else signs anyone in. Go: `modules/auth/move.go`.
 */
const CODE_TTL_MS = 60_000;

const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");

const notAllowed = () => new AuthServiceError("This account cannot be opened there.", "MOVE_NOT_ALLOWED", 403);
const badCode = () => new AuthServiceError("This sign-in link has expired. Please sign in.", "MOVE_CODE_INVALID", 401);

async function keepMoveCode(row: { challenge: string; google?: GoogleAccount; sessionId?: string; temporaryCredentialId?: string | null; to: string; userId?: string }) {
  const code = randomBytes(32).toString("base64url");
  await MoveCodeModel.create({ ...row, codeHash: sha256(code), expiresAt: new Date(Date.now() + CODE_TTL_MS) });

  return code;
}

/**
 * Google sign-in for a client's address (G2). Google answers only addresses registered with
 * it, so the answer comes to ours and stays here: a client owns their own name, and the
 * answer would open any account. A code goes on instead, and all of the sign-in's rules are
 * `arriveWithCode`'s, there. The nonce in the answer is the challenge, so it is the answer to
 * the very page that holds the secret.
 */
export async function makeGoogleMoveCode(input: MoveGoogleInput) {
  const row = await nativeBrandAtHost(input.to);
  // In Preview its testers sign in with Google too; who they are is checked there.
  if ((await nativeBrandHere()) || !row || !["GRACE", "LIVE", "OPEN", "PREVIEW"].includes(nativeBrandState(row))) throw notAllowed();

  const { nonce, ...google } = await verifyGoogleIdToken(input);
  if (!/^[A-Za-z0-9_-]{43}$/.test(nonce)) throw badCode();

  await connectToDatabase();
  const to = row.web?.host ?? "";

  return { code: await keepMoveCode({ challenge: nonce, google, to }), to };
}

/** Makes the code for the address `to`, empty for ours. */
export async function makeMoveCode(principal: ApiPrincipal, input: MoveInput) {
  let to = (input.to ?? "").trim().toLowerCase();
  if (!principal.sessionId) throw new AuthServiceError("Refresh session is invalid.", "INVALID_SESSION");
  // One of the two is always ours.
  const here = await nativeBrandHere();
  if ((to === "") === (here === null)) throw notAllowed();

  await connectToDatabase();
  const user = await UserModel.findById(principal.userId).select("hostelIds").lean<{ hostelIds?: Types.ObjectId[] } | null>();
  const hostelIds = (user?.hostelIds ?? []).map(String);
  if (here) {
    // A session is good at the client's address alone (`place` in `lib/auth.ts`), and this is the
    // only way out of it: with the branding over, and for somebody who has no other hostel to
    // open. Anybody else signs in at ours.
    if (!["ENDED", "OFF"].includes(nativeBrandState(here))) throw notAllowed();
    if (await hasHostelElsewhere(hostelIds)) throw notAllowed();
  } else {
    const row = await nativeBrandAtHost(to);
    if (!row || !nativeBrandShowsTo(row, principal.userId)) throw notAllowed();

    await hostelsOfBrand(row, hostelIds);
    to = row.web?.host ?? "";
  }

  return {
    code: await keepMoveCode({
      challenge: input.challenge,
      sessionId: principal.sessionId,
      temporaryCredentialId: principal.temporaryCredentialId ?? null,
      to,
      userId: principal.userId,
    }),
  };
}

/**
 * Spends the code and signs the person in here. Every other rule of a sign-in is
 * `issueSessionForUser`'s: a blocked account, or one with no hostel here, gets nothing.
 */
export async function arriveWithCode(input: ArriveInput, context?: { ipAddress?: string; userAgent?: string }) {
  await connectToDatabase();
  // Taken out before it is looked at: a second try, or a wrong one, finds nothing.
  const row = await MoveCodeModel.findOneAndDelete({ codeHash: sha256(input.code) }).lean<{
    challenge: string; expiresAt: Date; google?: GoogleAccount | null; sessionId: Types.ObjectId; temporaryCredentialId?: Types.ObjectId | null; to?: string; userId: Types.ObjectId;
  } | null>();
  const here = (await nativeBrandHere())?.web?.host ?? "";

  if (!row || (row.to ?? "") !== here || row.challenge !== sha256(input.secret) || row.expiresAt.getTime() <= Date.now()) throw badCode();

  if (row.google) return signInGoogleAccount(row.google, context);

  // Signed out over there in the meantime, or a borrowed login taken back.
  const temporaryCredentialId = row.temporaryCredentialId ? String(row.temporaryCredentialId) : undefined;
  const live = (await SessionModel.exists({ _id: row.sessionId, revokedAt: null, userId: row.userId })) &&
    (!temporaryCredentialId || (await isTemporaryCredentialActive(temporaryCredentialId)));
  const user = live ? await UserModel.findOne({ _id: row.userId, isDeleted: { $ne: true } }) : null;
  if (!user) throw badCode();

  return issueSessionForUser(user, context, { temporaryCredentialId });
}
