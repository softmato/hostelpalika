import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { FinanceServiceError } from "@/modules/finance/finance.errors";
import { UserModel } from "@hostel/db/models/User";

/**
 * The owner types their password again before an undo that puts money back on a
 * resident's bill (a voided bill, a waived fine). A Google-only account has no
 * password to type, and is told so rather than let through.
 */
export async function confirmOwnerPassword(principal: ApiPrincipal, password: string) {
  await connectToDatabase();

  const user = await UserModel.findById(principal.userId).select("+passwordHash").lean<{ passwordHash?: string } | null>();

  if (!user?.passwordHash) {
    throw new FinanceServiceError(
      "Your account signs in without a password. Set one in Profile first.",
      "PASSWORD_NOT_SET",
    );
  }

  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new FinanceServiceError("That password is not right.", "PASSWORD_INCORRECT");
  }
}
