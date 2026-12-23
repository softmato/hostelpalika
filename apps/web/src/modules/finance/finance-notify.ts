import type { Types } from "mongoose";

import { pointsEarnedBy } from "@/modules/finance/credit-score.service";
import {
  appUrl,
  getHostelName,
  resolveHostelAdminContacts,
  resolveHostelStaffUserIds,
  resolvePaymentGuardianUserIds,
  resolveResidentContact,
  resolveStaffWithCapability,
  sendNotificationEmail,
} from "@/modules/residents/resident-notify";
import { formatBsPeriod } from "@/lib/hostel-day";
import { REALTIME_TOPIC } from "@/lib/realtime/channels";
import { publishResourceChange } from "@/lib/realtime/server";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { sendPushToUsers } from "@/modules/notifications/push.service";
import { getOperationsConfig } from "@/modules/platform-config/operations-config";
import { renderReceiptById } from "@/modules/finance/receipt.service";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { PaymentEventModel } from "@hostel/db/models/PaymentEvent";
import { ReceiptModel } from "@hostel/db/models/Receipt";
import { ResidentModel } from "@hostel/db/models/Resident";
import type { EmailAttachment } from "@hostel/shared/email/sender";
import {
  type PaymentLine,
  paymentSummaryEmail,
} from "@hostel/shared/email/templates/hostel/staff-alerts";
import { gatewayUnhealthyEmail } from "@hostel/shared/email/templates/payment/gateway-unhealthy";
import { paymentRejectedEmail } from "@hostel/shared/email/templates/payment/payment-rejected";
import { paymentReversedEmail } from "@hostel/shared/email/templates/payment/payment-reversed";
import { paymentVerifiedEmail } from "@hostel/shared/email/templates/payment/payment-verified";

/**
 * Tell the owner (and `HOSTEL_ADMIN` members) what a warden just did with money —
 * an expense recorded, a resident's payment taken. Bell row and push in one
 * call, never the actor themselves, and never allowed to fail the write.
 */
export async function notifyHostelAdmins(input: {
  actionUrl: string;
  body: string;
  data: Record<string, string>;
  exceptUserId?: string;
  hostelId: Types.ObjectId | string;
  title: string;
}): Promise<void> {
  try {
    const admins = await resolveHostelStaffUserIds(input.hostelId, { adminsOnly: true });

    await Promise.all(
      admins
        .filter((userId) => userId !== input.exceptUserId)
        .map((userId) =>
          createInAppNotification({
            actionUrl: input.actionUrl,
            body: input.body,
            category: "PAYMENT",
            data: input.data,
            hostelId: input.hostelId.toString(),
            kind: "NORMAL",
            title: input.title,
            userId,
          }),
        ),
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "hostel_admin_notification_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
        type: input.data.type,
      }),
    );
  }
}

/**
 * One resident's bell row and push — the money moves that used to reach them
 * only if they happened to open Payments. Resolved through the resident
 * record's linked account; a desk registration with no account has no phone to
 * reach. Never throws.
 */
export async function notifyResident(input: {
  body: string;
  data: Record<string, string>;
  hostelId: Types.ObjectId | string;
  residentId: Types.ObjectId | string;
  title: string;
}): Promise<void> {
  try {
    const resident = await ResidentModel.findById(input.residentId)
      .select("userId")
      .lean<{ userId?: Types.ObjectId } | null>();

    if (!resident?.userId) return;

    await createInAppNotification({
      body: input.body,
      category: "PAYMENT",
      data: input.data,
      hostelId: input.hostelId.toString(),
      title: input.title,
      userId: resident.userId.toString(),
    });
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "resident_notification_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
        type: input.data.type,
      }),
    );
  }
}

/**
 * Many residents of one hostel at once — a billing run, the nightly fine run.
 * Each gets a bell row in their own words; the push is one batched Expo send
 * (`push: false` on the rows) so a hostel-wide run is one round trip, not forty.
 * Never throws.
 */
export async function notifyResidentsBatch(input: {
  hostelId: Types.ObjectId | string;
  pushBody: string;
  rows: { body: string; data: Record<string, string>; residentId: string }[];
  title: string;
}): Promise<void> {
  try {
    if (input.rows.length === 0) return;

    const residents = await ResidentModel.find({
      _id: { $in: input.rows.map((row) => row.residentId) },
    })
      .select("userId")
      .lean<{ _id: Types.ObjectId; userId?: Types.ObjectId }[]>();
    const userOf = new Map(
      residents.flatMap((resident) =>
        resident.userId ? [[resident._id.toString(), resident.userId.toString()] as const] : [],
      ),
    );
    const targets = input.rows.flatMap((row) => {
      const userId = userOf.get(row.residentId);
      return userId ? [{ ...row, userId }] : [];
    });

    if (targets.length === 0) return;

    const hostelId = input.hostelId.toString();

    await Promise.all(
      targets.map((target) =>
        createInAppNotification({
          body: target.body,
          category: "PAYMENT",
          data: target.data,
          hostelId,
          push: false,
          title: input.title,
          userId: target.userId,
        }),
      ),
    );
    await sendPushToUsers(
      targets.map((target) => target.userId),
      {
        body: input.pushBody,
        category: "PAYMENT",
        dataByUser: Object.fromEntries(targets.map((target) => [target.userId, target.data])),
        hostelId,
        title: input.title,
      },
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "resident_batch_notification_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
        title: input.title,
      }),
    );
  }
}

/** A billing run raised this month's rent: each billed resident hears it on their phone. */
export async function notifyInvoicesRaised(input: {
  billed: { amount: number; invoiceId: string; residentId: string }[];
  hostelId: Types.ObjectId | string;
  period: string;
}): Promise<void> {
  const month = formatBsPeriod(input.period) || input.period;

  await notifyResidentsBatch({
    hostelId: input.hostelId,
    pushBody: `Your rent for ${month} is ready. Tap to view and pay.`,
    rows: input.billed
      .filter((invoice) => invoice.amount > 0)
      .map((invoice) => ({
        body: `Your rent for ${month} is Rs ${invoice.amount.toLocaleString("en-US")}.`,
        data: { invoiceId: invoice.invoiceId, type: "INVOICE_RAISED" },
        residentId: invoice.residentId,
      })),
    title: "Rent bill ready",
  });
}

/** A warden took a resident's payment (cash, or approving their proof): tell the owner. */
export async function notifyAdminsOfStaffSettlement(input: {
  amount: number;
  eventId: string;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  staffUserId: string;
}): Promise<void> {
  const resident = await ResidentModel.findById(input.residentId)
    .select("firstName lastName")
    .lean<{ firstName?: string; lastName?: string } | null>()
    .catch(() => null);
  const name = `${resident?.firstName ?? ""} ${resident?.lastName ?? ""}`.trim() || "A resident";

  await notifyHostelAdmins({
    actionUrl: "/hostel-admin/payments",
    body: `A warden accepted Rs ${input.amount.toLocaleString("en-US")} from ${name}.`,
    data: { eventId: input.eventId, type: "STAFF_PAYMENT_ACCEPTED" },
    exceptUserId: input.staffUserId,
    hostelId: input.hostelId,
    title: "Payment accepted",
  });
}

/**
 * A checkout has settled: open Payments screens refresh, and everyone allowed to
 * see fees is told. That is the owner, the admins, wardens with `viewPayments`
 * and the resident's guardians with `canViewPayments`; the resident has their own
 * notice. Nobody at the hostel touches an online payment, so without this they
 * would only learn of it by looking. Never throws: the money is already booked.
 */
export async function notifyOnlinePayment(input: {
  amount: number;
  eventId: Types.ObjectId | string;
  hostelId: Types.ObjectId | string;
  provider: string;
  residentId: Types.ObjectId | string;
}): Promise<void> {
  try {
    const hostelId = input.hostelId.toString();
    const [resident, staff, guardians] = await Promise.all([
      ResidentModel.findById(input.residentId)
        .select("firstName lastName userId")
        .lean<{ firstName?: string; lastName?: string; userId?: Types.ObjectId } | null>(),
      resolveStaffWithCapability(input.hostelId, "viewPayments"),
      resolvePaymentGuardianUserIds(input.hostelId, input.residentId),
    ]);

    await publishResourceChange({
      hostelIds: [hostelId],
      topics: [REALTIME_TOPIC.PAYMENTS],
      userIds: resident?.userId ? [resident.userId.toString()] : [],
    });

    const name = [resident?.firstName, resident?.lastName].filter(Boolean).join(" ") || "A resident";
    const provider = input.provider.charAt(0) + input.provider.slice(1).toLowerCase();
    const tell = (userId: string, actionUrl: string, data: Record<string, string>) =>
      createInAppNotification({
        actionUrl,
        body: `${name} paid Rs ${input.amount.toLocaleString("en-US")} by ${provider}.`,
        category: "PAYMENT",
        data: { ...data, type: "ONLINE_PAYMENT_RECEIVED" },
        hostelId,
        kind: "NORMAL",
        title: "Online payment received",
        userId,
      });

    await Promise.all([
      ...staff.map((userId) => tell(userId, "/hostel-admin/payments", { eventId: String(input.eventId) })),
      ...guardians.map((userId) => tell(userId, "/guardian/dashboard", { audience: "GUARDIAN" })),
    ]);
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "online_payment_notification_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
      }),
    );
  }
}

/**
 * Tell the hostel's admins a claim is waiting (target §11.4, plan item 2.8).
 *
 * **Never throws.** The claim is already recorded by the time this runs, and a
 * failed notification must not fail the resident's submission — they did their
 * part, and the queue is still correct without the email.
 */
export async function notifyAdminsOfClaim(input: {
  amount: number;
  eventId: string;
  /** The invoice's own matching code — not anything the resident typed. */
  invoiceReference?: string | null;
  method: string;
  period: string | null;
  referenceNote: string | null;
  resident: { firstName?: string; hostelId: Types.ObjectId; lastName?: string };
  /** What the resident typed into the transaction-id field. Unverified. */
  transactionCode?: string | null;
}): Promise<void> {
  try {
    // Bell and push only. The email is the morning digest
    // (`sendAdminPaymentDigest`) — one per claim was dozens a day at month start.
    // By user id, not by email: an owner who signed up with a phone number has
    // a device token and no address, and was missing every claim push.
    const admins = (
      await resolveHostelStaffUserIds(input.resident.hostelId, { adminsOnly: true })
    ).map((userId) => ({ userId }));

    const residentName =
      `${input.resident.firstName ?? ""} ${input.resident.lastName ?? ""}`.trim();

    await Promise.all(
      admins.map(async (admin) => {
        if (admin.userId) {
          await createInAppNotification({
            // Approving is a one-click decision, so it happens in the bell.
            // Rejecting needs a written reason, so that one only deep-links.
            actions: [
              {
                endpoint: `/api/v1/hostel-admin/finance/events/${input.eventId}/approve`,
                key: "approve",
                label: "Verify payment",
                method: "POST",
              },
            ],
            // Clicking the row opens the review queue; the button decides in place.
            actionUrl: "/hostel-admin/payments",
            body: `${residentName} submitted proof of Rs ${input.amount.toLocaleString("en-US")}${
              input.period ? ` for ${formatBsPeriod(input.period) || input.period}` : ""
            }.`,
            category: "PAYMENT",
            data: { eventId: input.eventId },
            hostelId: input.resident.hostelId.toString(),
            title: "Payment proof submitted",
            userId: admin.userId.toString(),
          });
        }
      }),
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "payment_claim_notification_failed",
        eventId: input.eventId,
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
      }),
    );
  }
}

/**
 * Tell the **resident** we have their proof (target §11.2).
 *
 * The counterpart to {@link notifyAdminsOfClaim}, and it did not exist: a claim
 * mailed the hostel and left the person who submitted it with a spinner and no
 * confirmation of any kind. A resident whose transfer has already left their bank
 * and who then hears nothing for two days assumes the upload failed and either
 * pays twice or calls — and the second claim is refused as a duplicate, which
 * reads to them as the system losing their money.
 *
 * **Never throws.** The claim is recorded before this runs. A mail server having
 * a bad day must not turn a successful submission into an error the resident
 * sees, because the retry they would then make is the duplicate above.
 */
export async function notifyResidentOfClaim(input: {
  amount: number;
  hostelId: Types.ObjectId | string;
  invoiceId: string | null;
  period: string | null;
  /** False when the share sheet already showed the notice on the phone. */
  push?: boolean;
  /** The invoice's own code — not the transaction id the resident typed. */
  referenceCode: string | null;
  residentId: Types.ObjectId | string;
}): Promise<void> {
  try {
    const resident = await ResidentModel.findOne({
      _id: input.residentId,
      isDeleted: false,
    }).lean<{ userId?: Types.ObjectId } | null>();

    if (!resident) {
      return;
    }

    // Bell only. The resident is signed in when they upload, so the row lands on
    // the screen they are looking at; an email saying the same thing, followed
    // by the "verified" email, was two messages for one payment.
    if (resident.userId) {
      await createInAppNotification({
        // The row is informational — `kind: "NORMAL"` keeps it out of the
        // "Needs action" queue — but it still opens the ledger it is about.
        actionUrl: "/resident/payments",
        // "Sent for checking", never "received" on its own: the resident's
        // question is whether the money counted yet, and it has not.
        body: `Your proof of Rs ${input.amount.toLocaleString("en-US")}${
          input.period ? ` for ${formatBsPeriod(input.period) || input.period}` : ""
        } was sent to your hostel to check. Nothing is credited until they verify it.`,
        category: "PAYMENT",
        data: { invoiceId: input.invoiceId ?? undefined },
        hostelId: input.hostelId.toString(),
        kind: "NORMAL",
        push: input.push ?? true,
        title: "Payment proof sent",
        userId: resident.userId.toString(),
      });
    }
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "payment_proof_received_notification_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
        residentId: input.residentId.toString(),
      }),
    );
  }
}

/**
 * Tell the hostel's admins their online checkout is not working (item 6.7).
 *
 * **Outside the `sendPaymentEmails` switch, in-app.** A hostel that turned
 * payment emails off would otherwise be the hostel least likely to find out its
 * payment button has been broken for a week, which inverts the point of the
 * setting: it exists to reduce routine receipts, not to suppress the one message
 * that says money is not arriving.
 *
 * No action button. There is nothing to click that fixes a merchant credential
 * at the bank — the useful thing is the sentence, and a link to the screen where
 * the details live.
 *
 * **Never throws.** It is called from a scheduled job that has other hostels to
 * get to.
 */
/**
 * Tells every admin of the hostel that where its online rent goes just changed.
 * A stolen session that swapped the merchant is caught by the owner's phone, not
 * by a later reconciliation. Failures are logged; the change already happened and
 * was audited. Go: `financeadmin.alertPayoutChange`.
 */
export async function notifyGatewayChanged(input: {
  actorUserId: string;
  hostelId: Types.ObjectId | string;
  provider: string;
}): Promise<void> {
  try {
    const [hostelName, admins] = await Promise.all([
      getHostelName(input.hostelId),
      resolveHostelAdminContacts(input.hostelId),
    ]);
    const providerName = input.provider.charAt(0) + input.provider.slice(1).toLowerCase();
    const body =
      `${providerName} payout details for ${hostelName || "your hostel"} were changed. ` +
      "If you or your team did not do this, open payment setup now and change your password.";

    await Promise.all(
      admins
        .filter((admin) => admin.userId)
        .map((admin) =>
          createInAppNotification({
            body,
            category: "PAYMENT",
            createdBy: input.actorUserId,
            data: { provider: input.provider, type: "GATEWAY_CHANGED" },
            hostelId: input.hostelId.toString(),
            priority: "HIGH",
            title: "Payout details changed",
            userId: String(admin.userId),
          }),
        ),
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "gateway_change_alert_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
        provider: input.provider,
      }),
    );
  }
}

export async function notifyGatewayUnhealthy(input: {
  detail: string;
  hostelId: Types.ObjectId | string;
  provider: string;
  status: string;
}): Promise<void> {
  try {
    const [hostelName, admins] = await Promise.all([
      getHostelName(input.hostelId),
      resolveHostelAdminContacts(input.hostelId),
    ]);
    const providerName =
      input.provider.charAt(0) + input.provider.slice(1).toLowerCase();
    const title =
      input.status === "FAILING"
        ? `${providerName} payments are not going through`
        : `${providerName} payments are having trouble`;

    const email = gatewayUnhealthyEmail({
      detail: input.detail,
      hostelName,
      providerName,
      setupUrl: appUrl("/hostel-admin/payment-gateways"),
      title,
    });

    await Promise.all(
      admins.map(async (admin) => {
        if (admin.userId) {
          await createInAppNotification({
            body: input.detail,
            category: "PAYMENT",
            data: { provider: input.provider, status: input.status },
            hostelId: input.hostelId.toString(),
            title,
            userId: admin.userId.toString(),
          });
        }

        await sendNotificationEmail({
          hostelId: input.hostelId,
          action: "gateway_unhealthy",
          category: email.category, html: email.html,
          subject: email.subject,
          to: admin.email,
        });
      }),
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "gateway_health_notification_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
        provider: input.provider,
      }),
    );
  }
}

/**
 * Tell the resident what happened to their claim (target §11.4).
 *
 * Also the "verified" email for an eSewa/Khalti checkout, where the provider
 * verified the payment instead of a warden — one email for one fact.
 *
 * Same shape as the reversal notice below and for the same reason: the in-app
 * message is outside the email switch. A hostel with email off used to verify a
 * payment and tell the resident nothing at all (item 0.6).
 */
export async function notifyClaimReviewed(input: {
  hostelId: Types.ObjectId | string;
  invoiceId: string | null;
  outcome:
    | {
        kind: "verified";
        /** The settling event, so the push can say what it earned (todo C3). */
        eventId?: string;
        /** Set when the receipt went into the Resident Offer Program. */
        certificationCode?: string | null;
        /** How the money arrived, for the owner's confirmation. */
        method?: string;
        /**
         * The receipt document, so it can be rendered and attached. Separate
         * from `receiptNumber` because the number is what both emails *say* and
         * the id is what the PDF is built from — a receipt can exist with one
         * and not usefully with the other.
         */
        receiptId?: Types.ObjectId | string | null;
        receiptNumber: string | null;
        remainingAmount: number;
        verifiedAmount: number;
      }
    | { kind: "rejected"; rejectionReason: string };
  period: string | null;
  residentId: Types.ObjectId | string;
}): Promise<void> {
  const resident = await ResidentModel.findOne({
    _id: input.residentId,
    isDeleted: false,
  }).lean<{
    _id: Types.ObjectId;
    email?: string;
    firstName: string;
    lastName: string;
    userId?: Types.ObjectId;
  } | null>();

  if (!resident) {
    return;
  }

  const [config, hostelName, contact] = await Promise.all([
    getOperationsConfig(),
    getHostelName(input.hostelId),
    resolveResidentContact(resident),
  ]);

  // Named (Mangsir 2083 BS), never the raw 2083-08 key the push used to print.
  const period = formatBsPeriod(input.period) || input.period || "your account";
  const points =
    input.outcome.kind === "verified" && input.outcome.eventId && input.invoiceId
      ? await pointsEarnedBy(resident._id, input.invoiceId, input.outcome.eventId).catch(() => 0)
      : 0;

  if (resident.userId) {
    await createInAppNotification({
      actionUrl: "/resident/payments",
      body:
        input.outcome.kind === "verified"
          ? `Rs ${input.outcome.verifiedAmount.toLocaleString("en-US")} received for ${period}.${
              input.outcome.remainingAmount > 0
                ? ` Rs ${input.outcome.remainingAmount.toLocaleString("en-US")} still due.`
                : " Fully paid."
            }${
              input.outcome.certificationCode
                ? " Your receipt was added to the Resident Offer Program."
                : input.outcome.receiptNumber
                  ? ` Receipt ${input.outcome.receiptNumber}.`
                  : ""
            }${points > 0 ? ` +${points} points.` : ""}`
          : `Your payment proof for ${period} was not accepted: ${input.outcome.rejectionReason}`,
      category: "PAYMENT",
      data: { invoiceId: input.invoiceId ?? undefined },
      hostelId: input.hostelId.toString(),
      kind: "NORMAL",
      title:
        input.outcome.kind === "verified"
          ? input.outcome.method === "CASH"
            ? "Cash collected"
            : "Payment verified"
          : "Payment proof rejected",
      userId: resident.userId.toString(),
    });
  }

  if (!contact || !config.sendPaymentEmails) {
    return;
  }

  const email =
    input.outcome.kind === "verified"
      ? paymentVerifiedEmail({
          amount: input.outcome.verifiedAmount,
          certificationCode: input.outcome.certificationCode ?? null,
          hostelName,
          month: input.period ?? "",
          offerProgramUrl: appUrl("/resident/offer-program"),
          paymentsUrl: appUrl("/resident/payments"),
          receiptNumber: input.outcome.receiptNumber ?? "",
          remainingAmount: input.outcome.remainingAmount,
          residentName: contact.name ?? resident.firstName,
        })
      : paymentRejectedEmail({
          hostelName,
          month: input.period ?? "",
          paymentsUrl: appUrl("/resident/payments"),
          rejectionReason: input.outcome.rejectionReason,
          residentName: contact.name ?? resident.firstName,
        });

  // The receipt travels with the mail (target §4.4). A resident who needs proof
  // of rent for a visa, a loan or a landlord otherwise has to log in, find the
  // row and download it — and the one moment they are certainly reading is this
  // email. A render that fails costs the attachment, never the notification.
  const attachments =
    input.outcome.kind === "verified" && input.outcome.receiptId
      ? await receiptAttachment(input.outcome.receiptId)
      : [];

  await sendNotificationEmail({
    action: `payment_${input.outcome.kind}`,
    attachments,
    category: email.category, html: email.html,
    hostelId: input.hostelId,
    subject: email.subject,
    to: contact.email,
  });
}

/** The receipt PDF, or nothing at all if it cannot be rendered. */
async function receiptAttachment(
  receiptId: Types.ObjectId | string,
): Promise<EmailAttachment[]> {
  try {
    const { bytes, receiptNumber } = await renderReceiptById(receiptId, {});

    return [{ content: bytes, filename: `${receiptNumber}.pdf` }];
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "payment_receipt_attachment_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown receipt error",
        receiptId: receiptId.toString(),
      }),
    );

    return [];
  }
}

/**
 * The morning payments email to each hostel's admins: proofs still waiting to
 * be verified, and money that cleared in the last day.
 *
 * It replaces an email per claim and an email per cleared payment, which at the
 * start of a month was dozens a day to the same owner. The bell and push still
 * fire per claim as it arrives; this is the inbox's one summary. A hostel with
 * nothing in either line gets nothing.
 *
 * Runs on the `payment-reminders` cron (07:45 Nepal). **Never throws.**
 */
export async function sendAdminPaymentDigest(now = new Date()) {
  let hostels = 0;

  try {
    const config = await getOperationsConfig();

    if (!config.sendPaymentEmails) {
      return { hostels };
    }

    type Row = {
      amount: number;
      hostelId: Types.ObjectId;
      invoiceId?: Types.ObjectId | null;
      month?: string | null;
      residentId?: Types.ObjectId | null;
    };
    const since = new Date(now.getTime() - 86_400_000);
    // ponytail: platform-wide reads; add `{ source, status }` / `{ issuedAt }` indexes if these grow.
    const [waiting, received] = await Promise.all([
      PaymentEventModel.find({ source: "RESIDENT_CLAIM", status: "PENDING" })
        .select("amount hostelId invoiceId residentId")
        .lean<Row[]>(),
      ReceiptModel.find({ issuedAt: { $gte: since, $lt: now }, voidedAt: null })
        .select("amount hostelId month residentId")
        .lean<Row[]>(),
    ]);

    if (waiting.length + received.length === 0) {
      return { hostels };
    }

    const [residents, invoices] = await Promise.all([
      ResidentModel.find({
        _id: { $in: [...waiting, ...received].map((row) => row.residentId).filter(Boolean) },
      })
        .select("firstName lastName")
        .lean<{ _id: Types.ObjectId; firstName?: string; lastName?: string }[]>(),
      InvoiceModel.find({ _id: { $in: waiting.map((row) => row.invoiceId).filter(Boolean) } })
        .select("period")
        .lean<{ _id: Types.ObjectId; period?: string | null }[]>(),
    ]);
    const names = new Map(
      residents.map((resident) => [
        resident._id.toString(),
        `${resident.firstName ?? ""} ${resident.lastName ?? ""}`.trim(),
      ]),
    );
    const periods = new Map(invoices.map((invoice) => [invoice._id.toString(), invoice.period]));
    const byHostel = new Map<string, { received: PaymentLine[]; waiting: PaymentLine[] }>();
    const lists = (hostelId: Types.ObjectId) => {
      const key = hostelId.toString();

      if (!byHostel.has(key)) {
        byHostel.set(key, { received: [], waiting: [] });
      }

      return byHostel.get(key)!;
    };
    const line = (row: Row, month?: string | null): PaymentLine => ({
      amount: row.amount,
      month,
      name: names.get(String(row.residentId)) || "Resident",
    });

    for (const row of waiting) {
      lists(row.hostelId).waiting.push(line(row, periods.get(String(row.invoiceId))));
    }

    for (const row of received) {
      lists(row.hostelId).received.push(line(row, row.month));
    }

    await Promise.all(
      [...byHostel].map(async ([hostelId, tally]) => {
        const [hostelName, admins] = await Promise.all([
          getHostelName(hostelId),
          resolveHostelAdminContacts(hostelId),
        ]);
        const email = paymentSummaryEmail({
          ...tally,
          hostelName,
          paymentsUrl: appUrl("/hostel-admin/payments"),
        });

        await Promise.all(
          admins.map((admin) =>
            sendNotificationEmail({
              hostelId,
              action: "payment_digest",
              category: email.category, html: email.html,
              subject: email.subject,
              to: admin.email,
              topic: "PAYMENT_SUMMARY",
            }),
          ),
        );
        hostels += 1;
      }),
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        action: "payment_digest_failed",
        level: "warn",
        message: error instanceof Error ? error.message : "Unknown notification error",
      }),
    );
  }

  return { hostels };
}

/**
 * Telling a resident their money stopped counting (target §9.3, plan item 2.7).
 *
 * A reversal that nobody is told about is discovered from a dunning notice, and
 * the hostel discovers it from an angry phone call. It is the single most
 * important notification in the finance module and the current system does not
 * send it at all, because reversals happen through the unrestricted `PATCH`.
 *
 * **The in-app notification always fires.** `sendPaymentEmails` is an *email*
 * switch (§5.5, target §12) — the bug item 0.6 fixed was exactly this early
 * return taking the in-app message down with it, so a hostel with email off
 * changed a resident's balance and told them nothing.
 */
export async function notifyPaymentReversed(input: {
  amount: number;
  hostelId: Types.ObjectId | string;
  invoiceId?: string | null;
  outstandingAmount: number;
  period?: string | null;
  reason: string;
  residentId: Types.ObjectId | string;
}): Promise<void> {
  const resident = await ResidentModel.findOne({
    _id: input.residentId,
    isDeleted: false,
  }).lean<{
    _id: Types.ObjectId;
    email?: string;
    firstName: string;
    hostelId: Types.ObjectId;
    lastName: string;
    userId?: Types.ObjectId;
  } | null>();

  if (!resident) {
    return;
  }

  const [config, hostelName, contact] = await Promise.all([
    getOperationsConfig(),
    getHostelName(input.hostelId),
    resolveResidentContact(resident),
  ]);

  if (resident.userId) {
    await createInAppNotification({
      actionUrl: "/resident/payments",
      body: `A payment of Rs ${input.amount.toLocaleString("en-US")} was reversed: ${input.reason}`,
      category: "PAYMENT",
      data: { invoiceId: input.invoiceId ?? undefined },
      hostelId: input.hostelId.toString(),
      kind: "NORMAL",
      title: "Payment reversed",
      userId: resident.userId.toString(),
    });
  }

  if (contact && config.sendPaymentEmails) {
    const email = paymentReversedEmail({
      amount: input.amount,
      hostelName,
      outstandingAmount: input.outstandingAmount,
      paymentsUrl: appUrl("/resident/payments"),
      period: input.period ?? null,
      reason: input.reason,
      residentName: contact.name ?? resident.firstName ?? "there",
    });

    await sendNotificationEmail({
      action: "payment_reversed",
      category: email.category, html: email.html,
      hostelId: input.hostelId,
      subject: email.subject,
      to: contact.email,
    });
  }
}
