import { Schema, model, models } from "mongoose";

/**
 * One job of the Release button: what went out to one app, or did not (docs/NATIVE_BRANDING.md H7).
 * `.github/workflows/release-app.yml` posts it to `/api/v1/cron/app-release`; Go alone writes and
 * reads it (`nativebranding/releases.go`).
 */
const appReleaseSchema = new Schema(
  {
    /** `hostelpalika`, or a client's `slug` in NativeBrand. */
    app: { required: true, type: String },
    /** `UPDATE`: screens and fixes. `BUILD`: a new app file for the store. */
    kind: { enum: ["UPDATE", "BUILD"], required: true, type: String },
    channel: { enum: ["TEST", "REAL"], required: true, type: String },
    /** The press of the button, the same number for every app. One row per app and press. */
    run: { required: true, type: Number },
    commit: String,
    note: String,
    ok: { required: true, type: Boolean },
    /** The update number (docs/MOBILE_RELEASE.md §3.3): an update reaches only builds with the same one. */
    runtime: String,
    url: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const AppReleaseModel = models.AppRelease || model("AppRelease", appReleaseSchema);
