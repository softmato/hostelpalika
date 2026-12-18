import { Schema, model, models } from "mongoose";

/**
 * Resident edit history (owner, 2026-12-17). A resident who leaves owing money
 * can rewrite their own ID card, which the hostel's file shows live, and staff
 * can overwrite a phone or a name. Every such change keeps the old value here,
 * one row per save, per hostel, so the hostel can still tell who the person was.
 *
 * `changes` is personal data: a sealed JSON array of `{field, from, to}` in the
 * detailsData envelope. `fields` and `assetIds` stay plain so the list and the
 * file guard read them without decrypting — a replaced photo or ID scan stays
 * open to the hostel whose history holds it. Mirrors Go `hostelresidents/history.go`.
 */
const residentHistorySchema = new Schema(
  {
    hostelId: { ref: "Hostel", required: true, type: Schema.Types.ObjectId },
    residentId: { ref: "Resident", required: true, type: Schema.Types.ObjectId },
    /** `STAFF` edited the row; `RESIDENT_CARD` is the person changing their own ID card. */
    source: { enum: ["STAFF", "RESIDENT_CARD"], required: true, type: String },
    actorId: { default: null, ref: "User", type: Schema.Types.ObjectId },
    fields: { default: [], type: [String] },
    assetIds: { default: [], type: [Schema.Types.ObjectId] },
    changes: { required: true, type: String },
  },
  { timestamps: true },
);

residentHistorySchema.index({ hostelId: 1, residentId: 1, createdAt: -1 });
residentHistorySchema.index({ assetIds: 1, hostelId: 1 });

export const ResidentHistoryModel =
  models.ResidentHistory || model("ResidentHistory", residentHistorySchema);
