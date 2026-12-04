import { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { Role } from "@/lib/roles";
import { temporaryCredentialUsernameSchema } from "@/modules/auth/temporary-credential.validation";
import { TemporaryCredentialModel } from "@hostel/db/models/TemporaryCredential";
import { UserModel } from "@hostel/db/models/User";

/**
 * A creator's login: role CREATOR, a username (and optionally an email), a
 * password. Kept apart from the services so the referral service (superadmin
 * issuing a coupon with a login) and the creator service (sign-up, the portal)
 * can both use it without importing each other.
 */

/** Same shape as a temporary-access username: login tells the two apart by lookup, not by form. */
export const creatorUsernameSchema = temporaryCredentialUsernameSchema;

export class CreatorError extends Error {
  constructor(
    message: string,
    public errorCode = "CREATOR_ERROR",
    public status = 422,
  ) {
    super(message);
  }
}

/**
 * Free means no other account holds it and no temporary login ever used it.
 * Temporary usernames are unique for good (see `createTemporaryCredential`),
 * and that check looks here too, so a username names one login only and the
 * login lookup can never try two.
 */
export async function assertUsernameFree(username: string, exceptUserId?: Types.ObjectId | string | null) {
  await connectToDatabase();

  const [account, temporary] = await Promise.all([
    UserModel.exists({
      isDeleted: { $ne: true },
      username,
      ...(exceptUserId ? { _id: { $ne: new Types.ObjectId(String(exceptUserId)) } } : {}),
    }),
    TemporaryCredentialModel.exists({ username }),
  ]);

  if (account || temporary) {
    throw new CreatorError("That username is taken. Try another.", "USERNAME_TAKEN", 409);
  }
}

async function assertEmailFree(email: string, exceptUserId?: Types.ObjectId | null) {
  const taken = await UserModel.exists({
    email,
    isDeleted: { $ne: true },
    ...(exceptUserId ? { _id: { $ne: exceptUserId } } : {}),
  });

  if (taken) {
    throw new CreatorError("An account already uses this email.", "ACCOUNT_ALREADY_EXISTS", 409);
  }
}

/**
 * A new creator login. `verified` when a superadmin made it (they hand over
 * the username and password themselves); a creator's own sign-up verifies
 * its email first.
 */
export async function createCreatorUser(input: {
  email?: string | null;
  name: string;
  password: string;
  username: string;
  verified: boolean;
}) {
  await connectToDatabase();

  const email = input.email?.trim().toLowerCase() || undefined;

  await assertUsernameFree(input.username);

  if (email) {
    await assertEmailFree(email);
  }

  const now = new Date();
  const user = await UserModel.create({
    authProvider: "LOCAL",
    email,
    emailVerified: input.verified,
    ...(input.verified ? { emailVerifiedAt: now } : {}),
    name: input.name,
    passwordHash: await hashPassword(input.password),
    role: Role.CREATOR,
    status: "ACTIVE",
    username: input.username,
  });

  return user;
}

/** A superadmin's change to a creator's login: a new username, password or email. */
export async function updateCreatorUser(
  userId: Types.ObjectId,
  input: { email?: string | null; password?: string; username?: string },
) {
  await connectToDatabase();

  const set: Record<string, unknown> = {};

  if (input.username) {
    await assertUsernameFree(input.username, userId);
    set.username = input.username;
  }

  if (input.email) {
    const email = input.email.trim().toLowerCase();

    await assertEmailFree(email, userId);
    set.email = email;
  }

  if (input.password) {
    set.passwordHash = await hashPassword(input.password);
  }

  if (Object.keys(set).length > 0) {
    await UserModel.updateOne({ _id: userId, role: Role.CREATOR }, { $set: set });
  }
}
