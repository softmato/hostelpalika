import { Schema, model, models } from "mongoose";

export const SIDEBAR_STYLES = ["compact", "open"] as const;
export type SidebarStyle = (typeof SIDEBAR_STYLES)[number];

const styleUsage = { durationMs: Number, views: Number };

/**
 * How one account likes its web portal, and how much it used each sidebar —
 * the numbers that will one day pick a single one. `_id` is the user's id, so
 * one row per account needs no index of its own. No defaults: an absent
 * `sidebarStyle` is "compact" (never chose), and upserts only `$inc`.
 */
const uiPreferenceSchema = new Schema(
  {
    _id: { ref: "User", type: Schema.Types.ObjectId },
    role: String,
    sidebarStyle: { enum: SIDEBAR_STYLES, type: String },
    sidebarSwitches: Number,
    sidebarIntroSeenAt: Date,
    sidebarUsage: { compact: styleUsage, open: styleUsage },
  },
  { timestamps: true },
);

export const UiPreferenceModel = models.UiPreference || model("UiPreference", uiPreferenceSchema);
