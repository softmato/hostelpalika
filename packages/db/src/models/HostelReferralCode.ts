import { Schema, model, models } from "mongoose";

/**
 * A code a new hostel types (or arrives with, on a `?ref=` link) when it
 * registers. Two kinds share one namespace so the registration form checks one
 * collection:
 *
 * - `HOSTEL` — one per hostel, made the first time its owner or a warden opens
 *   Invite hostels. Rewards come from the platform-wide program settings and go
 *   to both hostels.
 * - `PARTNER` — a content creator's coupon. Issued by a superadmin, or made
 *   `PENDING` when a creator signs up on their own until a superadmin sets its
 *   offer and turns it on. Carries its own offer for the hostel that uses it,
 *   and the commission the creator earns when that hostel buys its first plan.
 *
 * Not the resident `ReferralCode`: that one brings residents to a hostel, this
 * one brings hostels to the platform.
 */
const hostelReferralCodeSchema = new Schema(
  {
    code: { required: true, trim: true, type: String, unique: true, uppercase: true },
    kind: { enum: ["HOSTEL", "PARTNER"], required: true, type: String },
    /** HOSTEL codes only. */
    hostelId: { default: null, ref: "Hostel", type: Schema.Types.ObjectId },
    /** PARTNER codes: who the superadmin issued it to. */
    name: { default: "", trim: true, type: String },
    contact: { default: "", trim: true, type: String },
    note: { default: "", trim: true, type: String },
    /** PARTNER codes: extra plan time on the first plan purchase of the hostel that registers with it. */
    offerMonths: { default: 0, min: 0, type: Number },
    offerDays: { default: 0, min: 0, type: Number },
    /** PARTNER codes: percent off that first plan purchase. */
    discountPercent: { default: 0, max: 90, min: 0, type: Number },
    /** PARTNER codes: paid per referred hostel that buys a plan, a percent of what it paid. */
    commissionType: { default: "AMOUNT", enum: ["AMOUNT", "PERCENT"], type: String },
    commissionValue: { default: 0, min: 0, type: Number },
    /** PARTNER codes: the creator's login (role CREATOR), when they have one. */
    creatorUserId: { default: null, ref: "User", type: Schema.Types.ObjectId },
    /** PARTNER codes: where the creator's payouts go, saved by the creator. */
    payout: {
      type: new Schema(
        {
          method: { enum: ["ESEWA", "KHALTI", "BANK"], required: true, type: String },
          accountName: { required: true, trim: true, type: String },
          accountNumber: { required: true, trim: true, type: String },
          bankName: { default: "", trim: true, type: String },
        },
        { _id: false },
      ),
      default: null,
    },
    /** PENDING: a creator's own sign-up, not usable until a superadmin turns it on. */
    status: { default: "ACTIVE", enum: ["ACTIVE", "INACTIVE", "PENDING"], type: String },
    createdBy: { default: null, ref: "User", type: Schema.Types.ObjectId },
  },
  { timestamps: true },
);

hostelReferralCodeSchema.index(
  { hostelId: 1 },
  { partialFilterExpression: { kind: "HOSTEL" }, unique: true },
);

export const HostelReferralCodeModel =
  models.HostelReferralCode || model("HostelReferralCode", hostelReferralCodeSchema);
