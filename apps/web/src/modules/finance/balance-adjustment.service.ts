import { Types } from "mongoose";
import { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { REALTIME_TOPIC } from "@/lib/realtime/channels";
import { publishResourceChange } from "@/lib/realtime/server";
import { pinSchema } from "@/modules/auth/auth.validation";
import { confirmWithLockPin } from "@/modules/auth/lock-pin.service";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { getHostelLedger } from "@/modules/finance/invoice-list.service";
import { listBalanceAdjustments } from "@/modules/finance/money-rules.service";
import { ledgerLines } from "@/modules/reports/statement-pdf";
import { HostelSettingsModel } from "@hostel/db/models/HostelSettings";
import { UserModel } from "@hostel/db/models/User";

/**
 * The owner's correction to the statement balance — the hostel's main account
 * as this product counts it: opening balance + money in − money out.
 *
 * - **Add** puts money in (cash found, a deposit we never recorded).
 * - **Remove** takes it out (cash that went missing, a bank charge).
 * - **Set to** makes the balance a figure, e.g. what the bank says today; the
 *   server works out the difference from the statement itself.
 *
 * Owner only, with a reason and the account PIN on the request. Each one is a
 * line on the statement and on the finance audit trail, and none is ever
 * edited or deleted: a wrong one is corrected by another.
 */

export const balanceAdjustmentSchema = z
  .object({
    amount: z.coerce.number().int().min(-1_000_000_000).max(1_000_000_000),
    hostelId: z.string().optional(),
    mode: z.enum(["ADD", "REMOVE", "SET"]),
    pin: pinSchema,
    reason: z.string().trim().min(10, "Say why, in a few words (10 letters at least).").max(300),
  })
  .refine((input) => input.mode === "SET" || input.amount > 0, {
    message: "Type an amount above zero.",
    path: ["amount"],
  });

export class BalanceAdjustmentError extends Error {
  constructor(
    message: string,
    public errorCode: string,
    public status = 422,
  ) {
    super(message);
  }
}

const oid = (value: Types.ObjectId | string) => new Types.ObjectId(String(value));

/**
 * The statement's closing balance, from the same lines the PDF prints, so the
 * figure here is the one on the statement. `null` when the ledger came back
 * truncated: older rows are missing and any total would be short.
 */
export async function currentBalance(hostelId: Types.ObjectId | string, ownerId: string): Promise<number | null> {
  const ledger = await getHostelLedger(hostelId, { expensesFor: ownerId });

  if (ledger.truncated) return null;

  return ledgerLines(ledger).reduce(
    (sum, line) => sum + (line.kind === "credit" ? line.amount : line.kind === "debit" ? -line.amount : 0),
    0,
  );
}

export async function getBalanceAdjustments(hostelId: Types.ObjectId | string, principal: ApiPrincipal) {
  const [balance, adjustments] = await Promise.all([
    currentBalance(hostelId, principal.userId),
    listBalanceAdjustments(hostelId),
  ]);

  return { adjustments, balance };
}

export async function adjustBalance(
  hostelId: Types.ObjectId | string,
  input: z.infer<typeof balanceAdjustmentSchema>,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  // The PIN first: a wrong one must not even read the books.
  await confirmWithLockPin(principal.userId, input.pin);

  const id = oid(hostelId);
  const before = await currentBalance(id, principal.userId);

  if (input.mode === "SET" && before === null) {
    throw new BalanceAdjustmentError(
      "The statement is too long to total here. Use Add or Remove instead.",
      "BALANCE_UNKNOWN",
      409,
    );
  }

  const amount =
    input.mode === "ADD" ? input.amount : input.mode === "REMOVE" ? -input.amount : input.amount - (before ?? 0);

  if (amount === 0) {
    throw new BalanceAdjustmentError("The balance is already that amount.", "BALANCE_UNCHANGED");
  }

  const after = before === null ? null : before + amount;
  const user = await UserModel.findById(principal.userId).select("name").lean<{ name?: string } | null>();

  await HostelSettingsModel.updateOne(
    { hostelId: id },
    {
      $push: {
        balanceAdjustments: {
          amount,
          at: new Date(),
          balanceAfter: after,
          balanceBefore: before,
          by: principal.userId,
          byName: user?.name ?? "",
          mode: input.mode,
          reason: input.reason,
        },
      },
      $set: { updatedBy: principal.userId },
      $setOnInsert: { createdBy: principal.userId },
    },
    { upsert: true },
  );

  await auditFinanceAction(principal, {
    action: "BALANCE_ADJUSTED",
    amountAfter: after ?? 0,
    amountBefore: before ?? 0,
    entityId: id,
    entityType: "Hostel",
    hostelId: id,
    reason: `${input.mode} ${amount}: ${input.reason}`,
    source: "BALANCE_ADJUSTMENT",
  });

  // The statement, Home's figure and every open finance screen read it.
  await publishResourceChange({ hostelIds: [id.toString()], topics: [REALTIME_TOPIC.PAYMENTS] });

  return { adjustments: await listBalanceAdjustments(id), balance: after };
}
