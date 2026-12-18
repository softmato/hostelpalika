import { Types } from "mongoose";
import { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { HostelSettingsModel } from "@hostel/db/models/HostelSettings";

/**
 * Bills & receipts: the name and title printed under the receipt's signature
 * line ("WOW GROUP" / "Account Department"). Empty keeps the staff member who
 * took the money and "Received by". The Go receipt reads them; TS's standby
 * receipt has no signature block.
 */
export type ReceiptSettings = { signerName: string; signerTitle: string };

export const receiptSettingsSchema = z.object({
  hostelId: z.string().optional(),
  signerName: z.string().trim().max(60),
  signerTitle: z.string().trim().max(40),
});

export async function getReceiptSettings(hostelId: Types.ObjectId | string): Promise<ReceiptSettings> {
  await connectToDatabase();
  const stored = await HostelSettingsModel.findOne({ hostelId: new Types.ObjectId(String(hostelId)) })
    .select("receipt")
    .lean<{ receipt?: Partial<ReceiptSettings> } | null>();

  return { signerName: stored?.receipt?.signerName ?? "", signerTitle: stored?.receipt?.signerTitle ?? "" };
}

export async function saveReceiptSettings(
  hostelId: Types.ObjectId | string,
  input: z.infer<typeof receiptSettingsSchema>,
  principal: ApiPrincipal,
): Promise<ReceiptSettings> {
  await connectToDatabase();
  const id = new Types.ObjectId(String(hostelId));
  await HostelSettingsModel.updateOne(
    { hostelId: id },
    {
      $set: { receipt: { signerName: input.signerName, signerTitle: input.signerTitle }, updatedBy: principal.userId },
      $setOnInsert: { createdBy: principal.userId },
    },
    { upsert: true },
  );

  return getReceiptSettings(id);
}
