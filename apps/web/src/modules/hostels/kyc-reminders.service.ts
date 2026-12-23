import { connectToDatabase } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import { getHostelKyc } from "@/modules/hostels/hostel-kyc.service";
import { notifyHostelOwnerOf } from "@/modules/hostels/hostel-notify";
import { getSiteConfigSection } from "@/modules/platform-config/site-config.service";
import { sendNotificationEmail } from "@/modules/residents/resident-notify";
import { HostelModel } from "@hostel/db/models/Hostel";
import { UserModel } from "@hostel/db/models/User";
import { hostelDaysBetween } from "@hostel/shared/calendar/bs";
import { hostelKycReminderEmail } from "@hostel/shared/email/templates/hostel/hostel-kyc";

/** Each required step as the one next thing to do. */
const STEP_LABEL: Record<string, string> = {
  agreement: "Sign the agreement",
  details: "Boys, girls or co-living",
  documents: "Owner ID and PAN / VAT",
  location: "Map pin",
  photos: "Add 3 photos",
  rates: "Room types and rent",
};

type Kyc = Awaited<ReturnType<typeof getHostelKyc>>;

/** The daily nudge for a KYC not sent yet, or null when there is nothing to say. */
export function kycReminderText(kyc: Kyc | null) {
  const review = kyc?.review;
  if (!kyc || !review || (review.status !== "DRAFT" && review.status !== "REJECTED")) return null;
  if (review.missing.length === 0) {
    return {
      body: "Every required step is done. Open KYC and tap Send KYC.",
      title: review.status === "REJECTED" ? "Send your KYC again" : "Your KYC is ready to send",
    };
  }
  const left = review.missing.length;
  return {
    body: `Next: ${STEP_LABEL[review.missing[0]]}.`,
    title: `Complete your KYC: ${left} ${left === 1 ? "step" : "steps"} left`,
  };
}

/**
 * The days the nudge also goes by email, counted from sign-up: 1, 3, then every
 * 7th for 12 weeks. The bell and push carry the daily repeat. A day the
 * trial-ending email goes out (3 days before, and the last day) is left to it.
 */
export function kycEmailDue(createdAt: Date, now: Date, trialEndsAt?: Date | null) {
  if (trialEndsAt && [0, 3].includes(hostelDaysBetween(now, trialEndsAt))) return false;
  const day = hostelDaysBetween(createdAt, now);
  return day === 1 || day === 3 || (day > 0 && day <= 84 && day % 7 === 0);
}

/** The same nudge in the owner's inbox; an address can turn it off (`KYC_REMINDERS`). */
async function emailKycReminder(hostel: { _id: unknown; name?: string; ownerId: unknown; slug?: string }, missing: string[]) {
  const owner = await UserModel.findById(hostel.ownerId)
    .select("email name")
    .lean<{ email?: string; name?: string } | null>();
  if (!owner?.email) return;
  await sendNotificationEmail({
    hostelId: String(hostel._id),
    ours: true,
    action: "kyc_reminder",
    to: owner.email,
    topic: "KYC_REMINDERS",
    ...hostelKycReminderEmail({
      hostelName: hostel.name ?? "Your hostel",
      kycUrl: `${siteUrl()}/${encodeURIComponent(hostel.slug ?? "")}/admin/kyc`,
      nextStep: missing.length ? STEP_LABEL[missing[0]] : "",
      ownerName: owner.name,
      stepsLeft: missing.length,
      supportPhone: (await getSiteConfigSection("identity")).supportPhone || null,
    }),
  });
}

/**
 * One bell + push a day to the owner of each hostel whose KYC is not sent yet,
 * naming the next step, and an email on `kycEmailDue`'s days. Rides the payment-reminders cron; `kycRemindedOn` (the
 * Kathmandu date) is claimed first, so a re-run the same day sends nothing.
 * Mirrors Go `hostels.KycReminders`.
 */
export async function sendKycReminders(now = new Date()) {
  await connectToDatabase();
  const today = new Date(now.getTime() + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);
  const hostels = await HostelModel.find({
    $or: [{ "kyc.required": true }, { verificationStatus: { $nin: [null, "", "VERIFIED"] } }],
    isDeleted: { $ne: true },
    isDemoData: { $ne: true },
    "kyc.status": { $nin: ["SUBMITTED", "APPROVED"] },
    kycRemindedOn: { $ne: today },
    ownerId: { $ne: null },
  })
    .select("_id createdAt kyc.trialEndsAt name ownerId slug")
    .lean<
      { _id: unknown; createdAt: Date; kyc?: { trialEndsAt?: Date | null }; name?: string; ownerId: unknown; slug?: string }[]
    >();

  let sent = 0;
  for (const hostel of hostels) {
    const kyc = await getHostelKyc(String(hostel._id)).catch(() => null);
    const text = kycReminderText(kyc);
    if (!text) continue;
    const claim = await HostelModel.updateOne(
      { _id: hostel._id, kycRemindedOn: { $ne: today } },
      { $set: { kycRemindedOn: today } },
    );
    if (claim.modifiedCount === 0) continue;
    if (kycEmailDue(hostel.createdAt, now, hostel.kyc?.trialEndsAt)) {
      await emailKycReminder(hostel, kyc?.review?.missing ?? []).catch(() => null);
    }
    await notifyHostelOwnerOf(String(hostel.ownerId), String(hostel._id), {
      actionUrl: "/hostel-admin/kyc",
      ...text,
      type: "HOSTEL_KYC",
    });
    sent += 1;
  }
  return { checked: hostels.length, sent };
}
