import { Schema, model, models } from "mongoose";

/**
 * A creator asking to be paid what their coupon earned. Takes every EARNED
 * commission not already in a request (`HostelReferral.commission.withdrawalId`),
 * so the amount is fixed when asked. A superadmin pays it outside the app and
 * marks it PAID (those commissions become PAID) or REJECTED (they are freed for
 * the next request).
 */
const creatorWithdrawalSchema = new Schema(
  {
    codeId: { ref: "HostelReferralCode", required: true, type: Schema.Types.ObjectId },
    creatorUserId: { ref: "User", required: true, type: Schema.Types.ObjectId },
    amount: { min: 0, required: true, type: Number },
    /** Where to send it, as saved when the request was made. */
    payout: {
      method: { enum: ["ESEWA", "KHALTI", "BANK"], required: true, type: String },
      accountName: { required: true, type: String },
      accountNumber: { required: true, type: String },
      bankName: { default: "", type: String },
    },
    status: { default: "REQUESTED", enum: ["REQUESTED", "PAID", "REJECTED"], type: String },
    /** The transfer's reference when paid, or why it was turned down. */
    note: { default: "", trim: true, type: String },
    decidedAt: { default: null, type: Date },
    decidedBy: { default: null, ref: "User", type: Schema.Types.ObjectId },
  },
  { timestamps: true },
);

export const CreatorWithdrawalModel =
  models.CreatorWithdrawal || model("CreatorWithdrawal", creatorWithdrawalSchema);
