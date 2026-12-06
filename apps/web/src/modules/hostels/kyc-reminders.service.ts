import { connectToDatabase } from "@/lib/db";
import { getHostelKyc } from "@/modules/hostels/hostel-kyc.service";
import { notifyHostelOwnerOf } from "@/modules/hostels/hostel-notify";
import { HostelModel } from "@hostel/db/models/Hostel";

/** The step's title on the KYC screens (`hostel-admin-kyc-page.tsx` STEPS). */
const STEP_LABEL: Record<string, string> = {
  agreement: "Agreement",
  details: "Hostel details",
  documents: "Documents (owner ID and PAN / VAT)",
  facilities: "Facilities",
  food: "Weekly food",
  location: "Map pin",
  opening: "Opening balance",
  payments: "Rent payments",
  payout: "Booking payout",
  photos: "Photos (at least 3)",
  rates: "Room types & rent",
  rooms: "Rooms & floors",
  rules: "House rules",
};

type Kyc = Awaited<ReturnType<typeof getHostelKyc>>;

/** The daily nudge for a KYC not sent yet, or null when there is nothing to say. */
export function kycReminderText(kyc: Kyc | null) {
  const review = kyc?.review;
  if (!kyc || !review || (review.status !== "DRAFT" && review.status !== "REJECTED")) return null;
  if (review.missing.length === 0) {
    return {
      body: "Every required step is done. Open KYC and tap Submit to send it for review.",
      title: review.status === "REJECTED" ? "Send your KYC again" : "Your KYC is ready to send",
    };
  }
  const optional = kyc.steps.filter((step) => !step.done && !step.required).map((step) => STEP_LABEL[step.key]);
  return {
    body:
      `Still needed: ${review.missing.map((key) => STEP_LABEL[key]).join(", ")}.` +
      (optional.length ? ` Also left: ${optional.join(", ")}.` : ""),
    title: "Complete your KYC",
  };
}

/**
 * One bell + push a day to the owner of each hostel whose KYC is not sent yet,
 * naming the steps left. Rides the payment-reminders cron; `kycRemindedOn` (the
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
    .select("_id ownerId")
    .lean<{ _id: unknown; ownerId: unknown }[]>();

  let sent = 0;
  for (const hostel of hostels) {
    const text = kycReminderText(await getHostelKyc(String(hostel._id)).catch(() => null));
    if (!text) continue;
    const claim = await HostelModel.updateOne(
      { _id: hostel._id, kycRemindedOn: { $ne: today } },
      { $set: { kycRemindedOn: today } },
    );
    if (claim.modifiedCount === 0) continue;
    await notifyHostelOwnerOf(String(hostel.ownerId), String(hostel._id), {
      actionUrl: "/hostel-admin/kyc",
      ...text,
      type: "HOSTEL_KYC",
    });
    sent += 1;
  }
  return { checked: hostels.length, sent };
}
