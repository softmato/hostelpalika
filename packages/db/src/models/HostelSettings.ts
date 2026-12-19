import { Schema, model, models } from "mongoose";

/**
 * Per-hostel operational settings (ARCHITECTURE.md §5, second level of the
 * PlatformConfig → HostelSettings hierarchy). One document per hostel.
 */
const hostelSettingsSchema = new Schema(
  {
    hostelId: {
      ref: "Hostel",
      required: true,
      type: Schema.Types.ObjectId,
      unique: true,
    },
    cookPortalEnabled: { default: false, type: Boolean },
    /**
     * Whether the cook account may add what it spends (docs/EXPENSES_PLAN.md §1).
     * Off until the owner turns it on: the cook login can be a shared phone, and
     * money is not part of the cook portal by default.
     */
    cookCanRecordExpenses: { default: false, type: Boolean },
    /**
     * Whether the cook may enter what the kitchen took from the store
     * (docs/INVENTORY_PLAN.md). Off until the owner turns it on; the Cook tab
     * now saves the finer list below and keeps this in step.
     */
    cookCanUseStock: { default: false, type: Boolean },
    // What the kitchen may do in stock: USE (used and wasted), COUNT, RECEIVE, BUY.
    // Absent on hostels that only ever had the switch above (apps/web cook-actions.ts).
    cookStockActions: { default: undefined, type: [String] },
    // The owner asks cooks to lock the app with a fingerprint (apps/mobile `lib/app-lock.ts`).
    cookFingerprintLock: { default: false, type: Boolean },
    cookName: { trim: true, type: String },
    cookUserId: { ref: "User", type: Schema.Types.ObjectId },
    /**
     * When the current shared cook password was issued. Only the bcrypt hash is
     * ever stored, so this timestamp (plus the account's `mustChangePassword`
     * flag) is what the dashboard shows in place of the password itself.
     */
    cookCredentialIssuedAt: Date,
    /**
     * Geofence + attendance configuration (PHASES.md §4.1). Radii are metres
     * from the hostel's own coordinates. The platform sets the ceilings; a
     * hostel admin tunes within them.
     */
    attendance: {
      type: {
        /** Absence streak (days) that raises an AttendanceAlert. */
        absenceAlertDays: { default: 14, max: 90, min: 1, type: Number },
        enabled: { default: false, type: Boolean },
        /** Last time `enabled` went false → true; the absence alert counts from here. */
        enabledAt: Date,
        insideZoneRadiusMeters: { default: 50, max: 500, min: 10, type: Number },
        nearbyZoneRadiusMeters: { default: 200, max: 2000, min: 20, type: Number },
        /** How long raw AttendanceLog rows are kept before the purge job. */
        retentionDays: { default: 600, max: 1095, min: 30, type: Number },
        /** Local times (HH:mm) the mobile app is expected to ping at. */
        pingTimes: { default: ["06:00", "08:00", "22:00"], type: [String] },
        /**
         * The nightly "are you in tonight?" prompt.
         *
         * ## Why it lives under `attendance` and not beside it
         *
         * Because this is the settings block a warden opens when they want to
         * change anything about how the hostel tracks who is in. Splitting the
         * prompt into a sibling block would mean two screens, two endpoints and
         * two chances for a hostel to have the geofence on and the prompt off
         * without anybody noticing the difference — and the two answer the same
         * question by different means.
         *
         * It is deliberately **one field on one document**: the app's editor and
         * the web's editor both `PATCH` the existing attendance-settings route,
         * so a warden who changes the hour on their phone has changed it on the
         * website by the time they look. That is the whole "single source"
         * requirement, and it is satisfied by not adding a second store rather
         * than by syncing two.
         */
        nightStatus: {
          type: {
            /**
             * **On by default**, and a hostel has to opt *out*.
             *
             * The opposite of how the geofence next door works, deliberately.
             * The geofence reads a resident's location whether or not they are
             * thinking about it, so it defaults off and has to be chosen. This
             * asks a question the resident answers or ignores — nothing is read,
             * nothing is inferred from silence — and a hostel that has to
             * discover a setting before anybody is ever asked is a hostel where
             * the warden keeps knocking on doors.
             *
             * `false` is stored only when somebody explicitly turns it off,
             * which is why the sender tests `$ne: false` rather than `=== true`:
             * a settings document written before this field existed has no value
             * at all, and that absence has to mean the default rather than "off".
             */
            promptEnabled: { default: true, type: Boolean },
            /**
             * `HH:mm` in Nepal. 20:00 unless the warden says otherwise.
             *
             * Bounded 17:00–23:45 by `parsePromptTime` rather than by the
             * schema, because the reason for the bound is the night boundary
             * and that reasoning belongs beside the boundary. An out-of-range
             * value here means the hostel is skipped, never that it is prompted
             * at an hour nobody chose.
             */
            promptTime: { default: "20:00", type: String },
            /**
             * How often whoever has not answered is asked again: 15, 30 or 60
             * minutes, until five hours after `promptTime` or 01:00. Anything
             * else — including the `remindAfterMinutes` this replaced, still on
             * older documents — reads as the default 30. See `promptRound`.
             */
            repeatEveryMinutes: { default: 30, enum: [15, 30, 60], type: Number },
          },
          default: () => ({}),
        },
      },
      default: () => ({}),
    },
    /**
     * Community feed controls (PHASES.md §5.1). Both default to the platform's
     * position: the feed is on, and the profanity mask is on — a hostel may turn
     * either off for its own residents.
     */
    community: {
      type: {
        enabled: { default: true, type: Boolean },
        profanityFilterEnabled: { default: true, type: Boolean },
      },
      default: () => ({}),
    },
    /**
     * Fine for paying rent late — see `late-fine.service`. When on, a month's
     * bill is due on day `graceDays` and every day after that adds the fine to
     * the unpaid bill as one `Late fine` line.
     */
    lateFine: {
      type: {
        enabled: { default: false, type: Boolean },
        /** Rupees a day, or a percent of the bill a day. */
        mode: {
          default: "PER_DAY_AMOUNT",
          enum: ["PER_DAY_AMOUNT", "PER_DAY_PERCENT"],
          type: String,
        },
        rate: { default: 0, min: 0, type: Number },
        /** Days from the 1st the bill can be paid without a fine. */
        graceDays: { default: 5, max: 28, min: 1, type: Number },
        /** Last off → on. No bill is fined for days before this. */
        enabledAt: Date,
      },
      default: () => ({}),
    },
    /**
     * Custom branding (plans service `public-page-branding`): the name and logo
     * shown in place of the platform's inside the portal, the app and resident mail,
     * plus the accent theme.
     * Kept when the plan lapses; served only while the plan includes it. Read
     * from the main hostel, so branches carry their parent's. `logoUrl` is the
     * public-bucket URL resolved by the server from `logoAssetId`, never sent in.
     */
    branding: {
      displayName: { default: "", maxlength: 40, trim: true, type: String },
      logoAssetId: { default: null, ref: "FileAsset", type: Schema.Types.ObjectId },
      logoUrl: { default: "", trim: true, type: String },
      /** Accent theme id from `@hostel/shared/brand/themes`; "palika" is the platform green. */
      theme: { default: "palika", maxlength: 20, trim: true, type: String },
    },
    /**
     * Bills & receipts: what the receipt prints under its signature line. Empty
     * keeps the staff member who took the money and "Received by".
     */
    receipt: {
      signerName: { default: "", maxlength: 60, trim: true, type: String },
      signerTitle: { default: "", maxlength: 40, trim: true, type: String },
      /** 9-digit PAN/VAT printed beside the signature on bills and receipts. */
      panNumber: { default: "", maxlength: 9, trim: true, type: String },
    },
    /** A page of the hostel's own that links to its HostelPalika page. See `hostel-backlink.service`. */
    backlink: {
      checkedAt: { default: null, type: Date },
      status: { default: null, enum: ["NOT_FOUND", "SELF_REPORTED", "UNREACHABLE", "VERIFIED", null], type: String },
      url: { default: "", maxlength: 500, trim: true, type: String },
    },
    /** What a resident can take on khata, and its price. See `khata.service`. */
    khataItems: {
      type: [
        {
          name: { maxlength: 40, required: true, trim: true, type: String },
          price: { min: 1, required: true, type: Number },
          active: { default: true, type: Boolean },
          imageAssetId: { default: null, ref: "FileAsset", type: Schema.Types.ObjectId },
        },
      ],
      default: [],
    },
    /**
     * The hostel's bank balance on the day it started with us, so the app's
     * statement balance matches the bank (docs/FIELD_FIXES_2026_10.md §4).
     * Absent until the owner sets it; the KYC step asks for it.
     */
    openingBalance: {
      type: {
        amount: { required: true, type: Number },
        asOf: { required: true, type: Date },
        setAt: Date,
        setBy: { ref: "User", type: Schema.Types.ObjectId },
      },
      default: undefined,
    },
    /**
     * Owner corrections to the statement balance: money added, taken out, or
     * the balance set to a figure, each with a reason and the PIN. Never
     * edited or deleted — a wrong one is undone by another.
     *
     * ponytail: kept on the settings document because adjustments are rare (a
     * few a year); move to its own collection if a hostel ever piles up hundreds.
     */
    balanceAdjustments: {
      type: [
        {
          mode: { enum: ["ADD", "REMOVE", "SET"], required: true, type: String },
          /** Signed: what it adds to the balance. */
          amount: { required: true, type: Number },
          /** Null when the statement was too long to total. */
          balanceBefore: { default: null, type: Number },
          balanceAfter: { default: null, type: Number },
          reason: { maxlength: 300, required: true, trim: true, type: String },
          at: { required: true, type: Date },
          by: { ref: "User", type: Schema.Types.ObjectId },
          byName: { default: "", type: String },
        },
      ],
      default: undefined,
    },
    /**
     * Residents are kept by floor and room number (`HostelRoom`). On unless the
     * owner turns it off; off means room type only, the way it always was. A
     * hostel with no settings document reads as on.
     */
    roomTracking: { default: true, type: Boolean },
    /** Owner-chosen floor names keyed by floor number ("0", "-1", "3"); a floor with no entry reads as its ordinal. */
    floorNames: { of: String, type: Map },
    /** The floors top to bottom as the owner dragged them; a floor not listed follows in number order. Absent = number order. */
    floorOrder: { default: undefined, type: [Number] },
    /** How a leaving month is charged unless the move-out sheet says otherwise. */
    moveOutCharge: { default: "TILL_DAY", enum: ["FULL_MONTH", "TILL_DAY"], type: String },
    /** A resident's leaving date must be at least this many days ahead (field review E5). */
    moveOutNoticeDays: { default: 0, max: 90, min: 0, type: Number },
    /** The same notice set in Bikram Sambat months instead; days is 0 while this is set. No default: absent means days. */
    moveOutNoticeMonths: { max: 6, min: 0, type: Number },
    /**
     * What a resident gets off for days away (home, holiday) — see
     * `resident-leave.service`. `FOOD` = `foodPerDay` rupees a day; `FULL_DAY`
     * = the day's share of their rent. Days fewer than `minDays` earn nothing.
     */
    leave: {
      type: {
        enabled: { default: false, type: Boolean },
        mode: { default: "FOOD", enum: ["FOOD", "FULL_DAY"], type: String },
        foodPerDay: { default: 0, min: 0, type: Number },
        minDays: { default: 3, max: 31, min: 1, type: Number },
      },
      default: () => ({}),
    },
    createdBy: { ref: "User", type: Schema.Types.ObjectId },
    updatedBy: { ref: "User", type: Schema.Types.ObjectId },
  },
  { timestamps: true },
);

export const HostelSettingsModel =
  models.HostelSettings || model("HostelSettings", hostelSettingsSchema);
