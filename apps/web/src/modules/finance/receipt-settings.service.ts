import { Types } from "mongoose";
import { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelSettingsModel } from "@hostel/db/models/HostelSettings";

/**
 * Bills & receipts: the name and title printed under the receipt's signature
 * line ("WOW GROUP" / "Account Department"). Empty keeps the staff member who
 * took the money and "Received by". A branch that sets none uses its main
 * hostel's, so the main hostel's style is every branch's default. The Go
 * receipt prints them; TS's standby receipt has no signature block.
 */
export type ReceiptSettings = { signerName: string; signerTitle: string };
export type ReceiptSettingsView = { branch: boolean; inherited: boolean; settings: ReceiptSettings };

export const receiptSettingsSchema = z.object({
  hostelId: z.string().optional(),
  /** A branch drops its own and follows its main hostel again. */
  inherit: z.boolean().optional(),
  signerName: z.string().trim().max(60).optional().default(""),
  signerTitle: z.string().trim().max(40).optional().default(""),
});

const oid = (value: Types.ObjectId | string) => new Types.ObjectId(String(value));

async function stored(hostelId: Types.ObjectId): Promise<ReceiptSettings> {
  const row = await HostelSettingsModel.findOne({ hostelId })
    .select("receipt")
    .lean<{ receipt?: Partial<ReceiptSettings> } | null>();

  return { signerName: row?.receipt?.signerName ?? "", signerTitle: row?.receipt?.signerTitle ?? "" };
}

const isSet = (s: ReceiptSettings) => Boolean(s.signerName || s.signerTitle);

export async function getReceiptSettings(hostelId: Types.ObjectId | string): Promise<ReceiptSettingsView> {
  await connectToDatabase();
  const id = oid(hostelId);
  const [own, hostel] = await Promise.all([
    stored(id),
    HostelModel.findById(id).select("parentHostelId").lean<{ parentHostelId?: Types.ObjectId | null } | null>(),
  ]);
  const parent = hostel?.parentHostelId ?? null;

  if (parent && !isSet(own)) {
    const main = await stored(parent);
    return { branch: true, inherited: isSet(main), settings: main };
  }

  return { branch: Boolean(parent), inherited: false, settings: own };
}

export async function saveReceiptSettings(
  hostelId: Types.ObjectId | string,
  input: z.infer<typeof receiptSettingsSchema>,
  principal: ApiPrincipal,
): Promise<ReceiptSettingsView> {
  await connectToDatabase();
  const id = oid(hostelId);
  await HostelSettingsModel.updateOne(
    { hostelId: id },
    input.inherit
      ? { $set: { updatedBy: principal.userId }, $setOnInsert: { createdBy: principal.userId }, $unset: { receipt: "" } }
      : {
          $set: { receipt: { signerName: input.signerName, signerTitle: input.signerTitle }, updatedBy: principal.userId },
          $setOnInsert: { createdBy: principal.userId },
        },
    { upsert: true },
  );

  return getReceiptSettings(id);
}
