/**
 * Clears the "Needs action" pile-up left by the old rule that any notification
 * with a link was an action (2026-12-11).
 *
 *  - Rows that only ever announced something ("New resident registered") turn
 *    NORMAL: they stay in the inbox, they just stop asking for an answer.
 *  - The four real requests made before they carried an id (admission form,
 *    join request, room change, payout check) can never be settled now, so
 *    they are marked done; their live queues are on Residents, Rooms and
 *    Bookings.
 *  - Rows that were created as actions on purpose, or carry inline buttons,
 *    are left alone.
 *
 * Dry run by default; pass --apply to write.
 *   npm --prefix apps/web run migrate:notification-pileup
 *   npm --prefix apps/web run migrate:notification-pileup -- --apply
 */
import nextEnv from "@next/env";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dirname = path.dirname(fileURLToPath(import.meta.url));
nextEnv.loadEnvConfig(path.resolve(dirname, "../../.."));

if (!process.env.MONGODB_URI) {
  throw new Error("MONGODB_URI is required.");
}

const apply = process.argv.includes("--apply");

// Created with kind: "ACTION" on purpose, each settled by its own flow.
const DELIBERATE_CATEGORIES = [
  "COMPLAINT",
  "HOSTEL_APPROVAL",
  "INQUIRY",
  "KHATA",
  "NIGHT_STATUS",
  "SERVICE_PROVIDER",
  "SOS",
  "STOCK",
  "STORE_ORDER",
];
const REQUESTS = [
  { idKey: "formId", type: "ADMISSION_FORM" },
  { idKey: "applicantId", type: "JOIN_REQUEST" },
  { idKey: "residentId", type: "ROOM_CHANGE_REQUEST" },
  { idKey: "hostelId", type: "PAYOUT_ACCOUNT_REVIEW" },
];

await mongoose.connect(process.env.MONGODB_URI);
const notifications = mongoose.connection.collection("notifications");

const pending = {
  actionState: "PENDING",
  kind: "ACTION",
  $or: [{ actions: { $exists: false } }, { actions: null }, { actions: { $size: 0 } }],
};
const now = new Date();

// Old real requests without the id that settles them.
const stale = {
  ...pending,
  $and: [{ $or: REQUESTS.map(({ idKey, type }) => ({ "data.type": type, [`data.${idKey}`]: { $exists: false } })) }],
};
// Announcements: not a deliberate category, not a request, not a scheduled job.
const announcements = {
  ...pending,
  category: { $nin: DELIBERATE_CATEGORIES },
  "data.type": { $nin: REQUESTS.map((request) => request.type) },
  "data.job": { $exists: false },
};

const staleCount = await notifications.countDocuments(stale);
const announcementCount = await notifications.countDocuments(announcements);
console.log(`${apply ? "" : "[dry] "}${staleCount} old requests to mark done, ${announcementCount} announcements to turn NORMAL.`);

if (apply) {
  await notifications.updateMany(stale, {
    $set: { actionState: "COMPLETED", actionTakenAt: now, actionTakenKey: "cleanup", updatedAt: now },
  });
  await notifications.updateMany(announcements, { $set: { kind: "NORMAL", updatedAt: now } });
  console.log("Done.");
}

await mongoose.disconnect();
