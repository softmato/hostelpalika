/**
 * What a person can mute, and which emails are optional: one list for the app's
 * and the web's Settings › Notifications.
 */

/**
 * Categories a person can reasonably choose to mute, with the copy the screen
 * shows.
 *
 * A deliberately short list. Every string here has to match a `category` that
 * `publishNewNotification` actually sends, or the switch is decoration — so this
 * is the subset that is both real and safe to silence. **`SOS` is absent on
 * purpose**: it cannot be muted, and offering a switch that the server overrides
 * would be a lie told in a settings screen.
 */
export const MUTABLE_CATEGORIES: { description: string; label: string; value: string }[] = [
  {
    description: "Rent due, payment verified, receipts",
    label: "Payments",
    value: "PAYMENT",
  },
  { description: "Meal announcements from your cook", label: "Food", value: "FOOD" },
  { description: "Notices your hostel publishes", label: "Notices", value: "NOTICE" },
  {
    description: "Replies and status changes on what you raised",
    label: "Complaints",
    value: "COMPLAINT",
  },
  {
    description: "Replies and reactions on your posts",
    label: "Community",
    value: "COMMUNITY",
  },
  {
    // `COMMUNITY_POST_MUTE_KEY` in apps/web/src/modules/community/community-notify.ts.
    description: "When someone posts in the community",
    label: "New community posts",
    value: "COMMUNITY_POST",
  },
];

/**
 * The emails a person can turn off. Mirrors `EMAIL_TOPICS` in
 * `apps/web/src/modules/notifications/email-topics.ts` — change both.
 *
 * Grouped by who receives them: a resident is never mailed payment summaries,
 * so the screen shows only the set that matches the account's role. Receipts,
 * sign-in codes, plan billing and safety mail are not here because they cannot
 * be turned off.
 */
export type EmailAudience = "resident" | "staff";

export const EMAIL_TOPICS: {
  audience: EmailAudience;
  description: string;
  label: string;
  value: string;
}[] = [
  {
    audience: "resident",
    description: "Before and after your hostel fee is due",
    label: "Rent reminders",
    value: "RENT_REMINDERS",
  },
  {
    audience: "resident",
    description: "Urgent notices from your hostel",
    label: "Notices",
    value: "NOTICES",
  },
  {
    audience: "resident",
    description: "When a complaint you raised is resolved or rejected",
    label: "Complaint updates",
    value: "COMPLAINT_UPDATES",
  },
  {
    audience: "staff",
    description: "Morning summary of payments to verify and received, and unpaid fees",
    label: "Payment summaries",
    value: "PAYMENT_SUMMARY",
  },
  {
    audience: "staff",
    description: "New complaints, and ones past their deadline",
    label: "Complaint alerts",
    value: "COMPLAINT_ALERTS",
  },
  {
    audience: "staff",
    description: "Residents away longer than your alert limit",
    label: "Attendance alerts",
    value: "ATTENDANCE_ALERTS",
  },
  {
    audience: "staff",
    description: "The next step, until your hostel KYC is sent",
    label: "KYC reminders",
    value: "KYC_REMINDERS",
  },
];
