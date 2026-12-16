import { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { ResidentModel } from "@hostel/db/models/Resident";
import { UserModel } from "@hostel/db/models/User";

type Line = { amount: number; basis: string; description: string };

type Row = {
  _id: Types.ObjectId;
  fineWaived?: boolean;
  fineWaiver?: { amount?: number; at?: Date; by?: Types.ObjectId };
  lines?: Line[];
  period?: string | null;
  residentId: Types.ObjectId;
  status: string;
  totalAmount: number;
  updatedAt?: Date;
  voidReason?: string;
  voidedAt?: Date;
  voidedBy?: Types.ObjectId;
};

export type CorrectionRow = {
  /** Fine taken off. Null on a waive made before the amount was kept. */
  amount: number | null;
  at: string | null;
  by: string | null;
  id: string;
  lines: Line[];
  period: string | null;
  reason: string | null;
  resident: { id: string; name: string; roomNumber: string | null };
  status: string;
  totalAmount: number;
};

const LIMIT = 200;

/**
 * The hostel's undo list: bills it voided and bills whose late fine it waived,
 * newest first, with who did it. Go twin: `corrections` in financeadmin.
 */
export async function listCorrections(hostelId: Types.ObjectId | string) {
  await connectToDatabase();

  const select = "fineWaived fineWaiver lines period residentId status totalAmount updatedAt voidReason voidedAt voidedBy";
  const [voided, waived] = await Promise.all([
    InvoiceModel.find({ hostelId, status: "VOID" }).sort({ voidedAt: -1, _id: -1 }).limit(LIMIT).select(select).lean<Row[]>(),
    InvoiceModel.find({ fineWaived: true, hostelId, status: { $ne: "VOID" } })
      .sort({ "fineWaiver.at": -1, _id: -1 })
      .limit(LIMIT)
      .select(select)
      .lean<Row[]>(),
  ]);
  const all = [...voided, ...waived];
  const residentIds = [...new Set(all.map((row) => row.residentId.toString()))];
  const userIds = [
    ...new Set(all.flatMap((row) => [row.voidedBy, row.fineWaiver?.by]).filter(Boolean).map((id) => id!.toString())),
  ];
  const [residents, users] = await Promise.all([
    ResidentModel.find({ _id: { $in: residentIds } })
      .select("firstName lastName roomNumber")
      .lean<{ _id: Types.ObjectId; firstName?: string; lastName?: string; roomNumber?: string | null }[]>(),
    UserModel.find({ _id: { $in: userIds } }).select("name").lean<{ _id: Types.ObjectId; name?: string }[]>(),
  ]);
  const residentOf = new Map(residents.map((row) => [row._id.toString(), row]));
  const nameOf = new Map(users.map((row) => [row._id.toString(), row.name ?? null]));

  const shape = (row: Row, kind: "VOID" | "WAIVE"): CorrectionRow => {
    const resident = residentOf.get(row.residentId.toString());
    const at = kind === "VOID" ? row.voidedAt : (row.fineWaiver?.at ?? row.updatedAt);
    const by = kind === "VOID" ? row.voidedBy : row.fineWaiver?.by;

    return {
      amount: kind === "VOID" ? row.totalAmount : (row.fineWaiver?.amount ?? null),
      at: at ? at.toISOString() : null,
      by: by ? (nameOf.get(by.toString()) ?? null) : null,
      id: row._id.toString(),
      lines: (row.lines ?? []).map(({ amount, basis, description }) => ({ amount, basis, description })),
      period: row.period ?? null,
      reason: kind === "VOID" ? (row.voidReason ?? null) : null,
      resident: {
        id: row.residentId.toString(),
        name: [resident?.firstName, resident?.lastName].filter(Boolean).join(" ") || "Resident",
        roomNumber: resident?.roomNumber ?? null,
      },
      status: row.status,
      totalAmount: row.totalAmount,
    };
  };

  return {
    voided: voided.map((row) => shape(row, "VOID")),
    waived: waived.map((row) => shape(row, "WAIVE")),
  };
}
