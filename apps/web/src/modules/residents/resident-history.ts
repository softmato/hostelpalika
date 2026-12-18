import { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { decryptPersonalData, encryptPersonalData, isPersonalDataEncryptionConfigured } from "@/lib/personal-data-crypto";
import { ResidentModel } from "@hostel/db/models/Resident";
import { ResidentHistoryModel } from "@hostel/db/models/ResidentHistory";
import { UserModel } from "@hostel/db/models/User";
import { UserResidentProfileModel } from "@hostel/db/models/UserResidentProfile";

/**
 * Resident edit history — see `@hostel/db/models/ResidentHistory`. Mirrors Go
 * `hostelresidents/history.go`; the two must write the same rows.
 */

export type HistoryChange = { field: string; from: unknown; to: unknown };

const CARD_FILES = ["photoAssetId", "signatureAssetId", "idDocumentAssetId"] as const;

export async function recordResidentHistory(
  hostelId: Types.ObjectId | string,
  residentId: Types.ObjectId | string,
  source: "STAFF" | "RESIDENT_CARD",
  actorId: Types.ObjectId | string | null,
  changes: HistoryChange[],
) {
  if (!changes.length || !isPersonalDataEncryptionConfigured()) return;
  const assetIds = changes
    .filter((c) => (CARD_FILES as readonly string[]).includes(c.field))
    .flatMap((c) => [c.from, c.to])
    .filter((v): v is string => typeof v === "string" && Types.ObjectId.isValid(v))
    .map((v) => new Types.ObjectId(v));
  await ResidentHistoryModel.create({
    actorId,
    assetIds,
    changes: encryptPersonalData(changes),
    fields: changes.map((c) => c.field),
    hostelId,
    residentId,
    source,
  });
}

type StaffSide = {
  depositAmount?: number | null;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  monthlyFee?: number | null;
  moveInDate?: Date | null;
  phone?: string | null;
  residentType?: string | null;
  roomType?: string | null;
};

/** What a staff edit moved on the row itself. */
export function staffChanges(before: StaffSide, after: StaffSide): HistoryChange[] {
  const day = (d?: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  const pairs: [string, unknown, unknown][] = [
    ["firstName", before.firstName ?? "", after.firstName ?? ""],
    ["lastName", before.lastName ?? "", after.lastName ?? ""],
    ["phone", before.phone ?? "", after.phone ?? ""],
    ["email", before.email ?? "", after.email ?? ""],
    ["roomType", before.roomType ?? "", after.roomType ?? ""],
    ["residentType", before.residentType ?? null, after.residentType ?? null],
    ["monthlyFee", before.monthlyFee ?? null, after.monthlyFee ?? null],
    ["depositAmount", before.depositAmount ?? 0, after.depositAmount ?? 0],
    ["moveInDate", day(before.moveInDate), day(after.moveInDate)],
  ];
  return pairs.filter(([, f, t]) => String(f) !== String(t)).map(([field, from, to]) => ({ field, from, to }));
}

type CardSnapshot = { fields: Record<string, unknown>; files: Record<string, string | null> };

/** The card as history compares it. Read before a save, and again after. */
export async function snapshotCard(userId: Types.ObjectId | string): Promise<CardSnapshot> {
  const rec = await UserResidentProfileModel.findOne({ isDeleted: { $ne: true }, userId })
    .select("encryptedData photoAssetId signatureAssetId idDocumentAssetId")
    .lean<{ encryptedData?: string; [k: string]: unknown } | null>();
  const snap: CardSnapshot = { fields: {}, files: {} };
  if (!rec) return snap;
  if (rec.encryptedData) {
    try {
      snap.fields = decryptPersonalData<Record<string, unknown>>(rec.encryptedData) ?? {};
    } catch {
      snap.fields = {};
    }
  }
  for (const k of CARD_FILES) snap.files[k] = rec[k] ? String(rec[k]) : null;
  return snap;
}

const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");

export function cardChanges(before: CardSnapshot, after: CardSnapshot): HistoryChange[] {
  const out: HistoryChange[] = [];
  for (const k of new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])) {
    let from = before.fields[k];
    let to = after.fields[k];
    if (JSON.stringify(from) === JSON.stringify(to) || (blank(from) && blank(to))) continue;
    // A drawn signature is an image in a string: recorded as changed, not copied.
    if (k === "signature") {
      from = blank(from) ? null : "(drawn signature)";
      to = blank(to) ? null : "(drawn signature)";
    }
    out.push({ field: k, from: from ?? null, to: to ?? null });
  }
  for (const k of CARD_FILES) {
    if ((before.files[k] ?? null) !== (after.files[k] ?? null)) {
      out.push({ field: k, from: before.files[k] ?? null, to: after.files[k] ?? null });
    }
  }
  return out.sort((a, b) => (a.field < b.field ? -1 : a.field > b.field ? 1 : 0));
}

/** Writes a card change onto every hostel row this person has. Never throws. */
export async function trackCardChange(userId: Types.ObjectId | string, before: CardSnapshot) {
  try {
    const changes = cardChanges(before, await snapshotCard(userId));
    if (!changes.length) return;
    const rows = await ResidentModel.find({ isDeleted: { $ne: true }, userId })
      .select("_id hostelId")
      .lean<{ _id: Types.ObjectId; hostelId: Types.ObjectId }[]>();
    for (const r of rows) {
      await recordResidentHistory(r.hostelId, r._id, "RESIDENT_CARD", userId, changes);
    }
  } catch (error) {
    console.error("resident history: card", error);
  }
}

/** GET /hostel-admin/residents/:id/history — the resident is already scope-checked. */
export async function listResidentHistory(resident: { _id: Types.ObjectId; hostelId: Types.ObjectId }) {
  await connectToDatabase();
  const rows = await ResidentHistoryModel.find({ hostelId: resident.hostelId, residentId: resident._id })
    .sort({ createdAt: -1, _id: -1 })
    .limit(200)
    .lean<{ _id: Types.ObjectId; actorId?: Types.ObjectId | null; changes: string; createdAt: Date; source: string }[]>();
  const actorIds = [...new Set(rows.map((r) => r.actorId).filter(Boolean).map(String))];
  const users = actorIds.length
    ? await UserModel.find({ _id: { $in: actorIds } }).select("name").lean<{ _id: Types.ObjectId; name?: string }[]>()
    : [];
  const names = new Map(users.map((u) => [String(u._id), u.name ?? ""]));
  return {
    history: rows.map((row) => {
      let changes: HistoryChange[] = [];
      try {
        changes = decryptPersonalData<HistoryChange[]>(row.changes) ?? [];
      } catch {
        changes = [];
      }
      return {
        id: String(row._id),
        at: row.createdAt,
        source: row.source,
        actor: row.actorId ? { id: String(row.actorId), name: names.get(String(row.actorId)) ?? "" } : null,
        changes: changes.map((c) => ({ field: c.field, from: c.from, to: c.to })),
      };
    }),
  };
}
