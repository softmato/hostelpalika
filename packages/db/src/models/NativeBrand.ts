import { Schema, model, models } from "mongoose";

import { positiveWholeRupees, wholeRupees } from "@hostel/db/models/finance-fields";
import { NATIVE_PARTS } from "@hostel/shared/plans/native-brand";

/**
 * Native Branding: a hostel renting HostelPalika under its own name, address, app and
 * mail (docs/NATIVE_BRANDING.md §3). One row per **main** hostel; it covers its branches.
 *
 * The row sits on top of the hostel and its plan and touches neither, so removing it
 * leaves a normal HostelPalika hostel. Whether the brand shows is never stored: it is
 * worked out from `stage`, `period.end` and `offAt` each time it is asked for
 * (`nativeStatus` in `@hostel/shared/plans/native-brand`, Go `nativebrand.StatusOf`).
 *
 * Superadmin routes write here, and those exist only in Go. The one other writer is a
 * paid period, on both servers, which moves `period`.
 */

/** Set by us. Once `LIVE`, the dates decide between live, grace, off and ended. */
export const NATIVE_BRAND_STAGES = ["SETUP", "PREVIEW", "LIVE"] as const;

/** Where a DNS or mail check stands. `BROKEN`: it was active and stopped passing. */
export const NATIVE_BRAND_LINK_STATUSES = ["PENDING", "ACTIVE", "BROKEN"] as const;

/** A DNS record the client copies, with the last answer for it. */
const dnsRecords = {
  default: [],
  type: [
    {
      _id: false,
      name: { required: true, type: String },
      ok: { default: false, type: Boolean },
      priority: Number,
      type: { type: String },
      value: { required: true, type: String },
    },
  ],
};

const text = (max: number) => ({ default: "", maxlength: max, trim: true, type: String });
const price = { ...positiveWholeRupees, required: true };

const nativeBrandSchema = new Schema(
  {
    hostelId: { ref: "Hostel", required: true, type: Schema.Types.ObjectId },
    /** The brand folder's name, the Expo channel and the end of the app id. Never reused. */
    slug: { lowercase: true, match: /^[a-z][a-z0-9]{2,30}$/, required: true, trim: true, type: String },
    stage: { default: "SETUP", enum: NATIVE_BRAND_STAGES, required: true, type: String },

    /**
     * What its package has beside the web portal. Left out on a client from before packages,
     * who has them all; an empty list is the web portal alone.
     */
    parts: { default: undefined, type: [{ enum: NATIVE_PARTS, type: String }] },
    /** What was agreed with this client, in whole rupees. Later price changes never move it. */
    price: {
      annual: price,
      halfYearly: price,
      monthly: price,
      /** Zero: waived for this client. */
      setup: { ...wholeRupees, required: true },
    },
    /** Of the setup, what is paid before the work starts. Null: half. */
    setupFirst: { default: null, ...wholeRupees },
    /** Their address is a name under ours, as agreed; its price is the list's `ours`. */
    ours: { default: null, type: Boolean },
    /** Our price for a change they asked for, until it is refused, or agreed and paid. Written by Go only (`change.go`). */
    offer: { default: null, type: Schema.Types.Mixed },
    /** The parts they know they can add. A new one is told once. */
    toldParts: { default: undefined, type: [String] },
    /** The running period: both ends are inside it. Empty until the go-live day. */
    period: {
      cycle: { default: null, enum: ["monthly", "halfYearly", "annual", null], type: String },
      end: { default: null, type: Date },
      /** The last instant to pay for the first period; null once it is paid. Its days are part of the period. */
      payBy: { default: null, type: Date },
      start: { default: null, type: Date },
    },
    /** The days the owner has to try it, in `PREVIEW`. No end: stopped by a problem they told us. */
    testing: { end: { default: null, type: Date }, start: { default: null, type: Date } },
    /** When the owner said that what they tried is right. */
    approvedAt: { default: null, type: Date },
    /** What they found while testing, until it is ready again. */
    problem: { default: null, type: { _id: false, at: Date, text: { maxlength: 1000, type: String } } },
    /** What we told them about the work, oldest first. */
    updates: [{ _id: false, at: Date, text: { maxlength: 1000, type: String } }],

    /** Our manual switch. Set = off since then, whatever the dates say. */
    offAt: { default: null, type: Date },
    /** Everybody has the portal since, free, while it waits for the day it goes live. */
    openAt: { default: null, type: Date },
    offReason: { default: null, maxlength: 500, trim: true, type: String },

    brand: {
      color: { default: "", match: /^(#[0-9a-f]{6})?$/, type: String },
      iconAssetId: { default: null, ref: "FileAsset", type: Schema.Types.ObjectId },
      iconUrl: { default: "", type: String },
      logoAssetId: { default: null, ref: "FileAsset", type: Schema.Types.ObjectId },
      logoUrl: { default: "", type: String },
      name: text(40),
      /** Under the phone icon, where about 12 letters fit. */
      shortName: text(12),
      supportEmail: { ...text(120), lowercase: true },
      supportPhone: text(20),
    },

    /** Their portal's address, e.g. `portal.wowresidency.com`. */
    web: {
      cloudflareId: { default: null, type: String },
      /** Its first hourly check in a row without an answer. */
      failingSince: { default: null, type: Date },
      host: { default: null, lowercase: true, trim: true, type: String },
      records: dnsRecords,
      status: { default: "PENDING", enum: NATIVE_BRAND_LINK_STATUSES, type: String },
      /** The Nepal day people were last told it does not open, `YYYY-MM-DD`. */
      toldOn: { default: null, type: String },
    },
    /** The mail domain in Resend, e.g. `mail.wowresidency.com`. */
    mail: {
      domain: { default: null, lowercase: true, trim: true, type: String },
      records: dnsRecords,
      resendId: { default: null, type: String },
      status: { default: "PENDING", enum: NATIVE_BRAND_LINK_STATUSES, type: String },
      /** The Nepal day people were last told it does not work, `YYYY-MM-DD`. */
      toldOn: { default: null, type: String },
    },

    android: {
      /** SHA-256 of every certificate the app is signed with (upload key, Play's key): `/.well-known/assetlinks.json`. */
      certificates: [{ match: /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, type: String }],
      liveVersion: { default: null, type: String },
      package: { default: null, trim: true, type: String },
      status: { default: null, type: String },
      storeUrl: { default: null, trim: true, type: String },
    },
    ios: {
      bundleId: { default: null, trim: true, type: String },
      liveVersion: { default: null, type: String },
      status: { default: null, type: String },
      storeUrl: { default: null, trim: true, type: String },
    },

    agreement: {
      assetId: { default: null, ref: "FileAsset", type: Schema.Types.ObjectId },
      /** `SMT/NB/<year>/<number>`, on the signed copy. */
      refCode: { default: null, type: String },
      signedAt: { default: null, type: Date },
      signerName: { default: null, type: String },
    },
    /** Signed copies a newer one took the place of. */
    pastAgreements: [{ assetId: { ref: "FileAsset", type: Schema.Types.ObjectId }, refCode: String }],
    /** Who sees the brand while the stage is `PREVIEW`. */
    testers: [{ ref: "User", type: Schema.Types.ObjectId }],
    /** The onboarding steps ticked by hand; the rest are checked by the server. */
    checklist: [{ type: String }],

    createdBy: { ref: "User", type: Schema.Types.ObjectId },
    updatedBy: { ref: "User", type: Schema.Types.ObjectId },
  },
  { timestamps: true },
);

nativeBrandSchema.index({ hostelId: 1 }, { unique: true });
nativeBrandSchema.index({ slug: 1 }, { unique: true });
// The two ways a brand is looked up: by the address asked for, or by the app asking.
// Partial, because most rows have none of them yet.
for (const key of ["web.host", "android.package", "ios.bundleId"]) {
  nativeBrandSchema.index({ [key]: 1 }, { partialFilterExpression: { [key]: { $type: "string" } }, unique: true });
}

export const NativeBrandModel = models.NativeBrand || model("NativeBrand", nativeBrandSchema);
