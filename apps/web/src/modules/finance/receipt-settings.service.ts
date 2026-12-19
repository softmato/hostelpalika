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
export type ReceiptSettings = { signerName: string; signerTitle: string; panNumber: string };
export type ReceiptSettingsView = {
  branch: boolean;
  /** The main hostel's live branches (0 on a branch): saving there asks "all branches?". */
  branches: number;
  /** Nothing saved: the main hostel's name over "Account Department". */
  default: boolean;
  inherited: boolean;
  settings: ReceiptSettings;
};

export const DEFAULT_SIGNER_TITLE = "Account Department";

export const receiptSettingsSchema = z.object({
  hostelId: z.string().optional(),
  /** A branch drops its own and follows its main hostel again. */
  inherit: z.boolean().optional(),
  /** On the main hostel: ALL puts it on every branch, THIS keeps each branch's receipt as it prints now. */
  scope: z.enum(["ALL", "THIS"]).optional(),
  signerName: z.string().trim().max(60).optional().default(""),
  signerTitle: z.string().trim().max(40).optional().default(""),
  panNumber: z.string().trim().regex(/^(\d{9})?$/, "A PAN/VAT number is 9 digits.").optional().default(""),
});

const oid = (value: Types.ObjectId | string) => new Types.ObjectId(String(value));

async function stored(hostelId: Types.ObjectId): Promise<ReceiptSettings> {
  const row = await HostelSettingsModel.findOne({ hostelId })
    .select("receipt")
    .lean<{ receipt?: Partial<ReceiptSettings> } | null>();

  return {
    signerName: row?.receipt?.signerName ?? "",
    signerTitle: row?.receipt?.signerTitle ?? "",
    panNumber: row?.receipt?.panNumber ?? "",
  };
}

const isSet = (s: ReceiptSettings) => Boolean(s.signerName || s.signerTitle || s.panNumber);

type HostelRow = { _id: Types.ObjectId; name?: string; parentHostelId?: Types.ObjectId | null };

const branchIds = async (main: Types.ObjectId) =>
  (await HostelModel.find({ isDeleted: { $ne: true }, parentHostelId: main }).select("_id").lean<{ _id: Types.ObjectId }[]>()).map(
    (row) => row._id,
  );

export async function getReceiptSettings(hostelId: Types.ObjectId | string): Promise<ReceiptSettingsView> {
  await connectToDatabase();
  const id = oid(hostelId);
  const [own, hostel] = await Promise.all([
    stored(id),
    HostelModel.findById(id).select("name parentHostelId").lean<HostelRow | null>(),
  ]);
  const parent = hostel?.parentHostelId ?? null;
  let settings = own;
  let inherited = false;
  let mainName = hostel?.name ?? "";

  if (parent) {
    const main = await HostelModel.findById(parent).select("name").lean<HostelRow | null>();
    mainName = main?.name || mainName;
    if (!isSet(own)) {
      settings = await stored(parent);
      inherited = isSet(settings);
    }
  }

  const fallback = !isSet(settings);

  return {
    branch: Boolean(parent),
    branches: parent ? 0 : (await branchIds(id)).length,
    default: fallback,
    inherited,
    settings: fallback ? { signerName: mainName, signerTitle: DEFAULT_SIGNER_TITLE, panNumber: "" } : settings,
  };
}

export async function saveReceiptSettings(
  hostelId: Types.ObjectId | string,
  input: z.infer<typeof receiptSettingsSchema>,
  principal: ApiPrincipal,
): Promise<ReceiptSettingsView> {
  await connectToDatabase();
  const id = oid(hostelId);
  const stamp = { $setOnInsert: { createdBy: principal.userId } };
  const put = (hostel: Types.ObjectId, value: ReceiptSettings) =>
    HostelSettingsModel.updateOne(
      { hostelId: hostel },
      { $set: { receipt: value, updatedBy: principal.userId }, ...stamp },
      { upsert: true },
    );

  if (input.inherit) {
    await HostelSettingsModel.updateOne(
      { hostelId: id },
      { $set: { updatedBy: principal.userId }, $unset: { receipt: "" }, ...stamp },
      { upsert: true },
    );
    return getReceiptSettings(id);
  }

  const view = await getReceiptSettings(id);
  const branches = view.branch ? [] : await branchIds(id);

  if (input.scope === "ALL") {
    if (branches.length) await HostelSettingsModel.updateMany({ hostelId: { $in: branches } }, { $unset: { receipt: "" } });
  } else {
    // THIS: a branch following the main hostel keeps what it prints now, as its own.
    for (const branch of branches) {
      if (!isSet(await stored(branch))) await put(branch, (await getReceiptSettings(branch)).settings);
    }
  }

  await put(id, { panNumber: input.panNumber, signerName: input.signerName, signerTitle: input.signerTitle });
  return getReceiptSettings(id);
}
