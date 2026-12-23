import { PLATFORM_NAME } from "../../../brand/brand";
import {
  ctaButton,
  detailsTable,
  emailLayout,
  escapeHtml,
  greeting,
  paragraph,
  smallPrint,
  textLink,
  type EmailContent,
} from "../layout";
import { formatRupees } from "./subscription-invoice";

/**
 * The two reminders about a plan payment that has not arrived: shortly before
 * it is due, and once it is late. `plan-due-reminders.service.ts` decides when;
 * these decide what is said. Both say to pay on the website and carry the link,
 * because the app may not.
 *
 * Both are short on purpose. The owner already has the invoice, figures and
 * all, from the day it was raised, so a reminder only has to say which payment,
 * how much, by when — and put the button where their thumb is.
 */

type PlanDueInput = {
  amountDue: number;
  /** The invoice PDF made it onto the email. */
  attached?: boolean;
  /** Already formatted for reading — see `emailDate`. */
  dueDate: string;
  hostelName: string;
  invoiceNumber: string;
  ownerName?: string;
  payUrl: string;
  planName: string;
};

/** The app takes no plan payments, so the email is where the owner is sent to pay. */
function payOnWebsite(payUrl: string) {
  return smallPrint(`Pay on the ${PLATFORM_NAME} website: ${textLink(payUrl, payUrl)}`);
}

const ATTACHED = smallPrint("The bill (PDF) is attached.");

const ALREADY_PAID =
  "Already paid? Send us a photo of the payment from your billing page.";

/** `today`, `tomorrow`, `in 3 days` — counted in Nepal calendar days. */
function dueWhen(daysUntilDue: number) {
  if (daysUntilDue <= 0) {
    return "today";
  }

  return daysUntilDue === 1 ? "tomorrow" : `in ${daysUntilDue} days`;
}

export function planDueSoonEmail(
  input: PlanDueInput & {
    daysUntilDue: number;
    /**
     * Whether the listing is already up. One that is not — a self-registered
     * hostel that has not paid yet — is told that paying is what puts it live.
     */
    live: boolean;
  },
): EmailContent {
  const when = dueWhen(input.daysUntilDue);

  return {
    category: "billing",
    subject: `Please pay your hostel plan fee ${when} — ${input.hostelName}`,
    html: emailLayout({
      bodyHtml: [
        greeting(input.ownerName),
        paragraph(
          `Please pay your <strong>${escapeHtml(input.planName)}</strong> fee for <strong>${escapeHtml(input.hostelName)}</strong> ${when}.`,
        ),
        detailsTable([
          { emphasis: true, label: "To pay", value: formatRupees(input.amountDue) },
          { label: "Pay by", value: input.dueDate },
          { label: "Bill no.", value: input.invoiceNumber },
        ]),
        ctaButton(input.payUrl, "Pay now"),
        payOnWebsite(input.payUrl),
        input.attached ? ATTACHED : "",
        input.live ? "" : smallPrint("Your hostel shows online after you pay."),
        smallPrint(ALREADY_PAID),
      ]
        .filter(Boolean)
        .join("\n"),
      eyebrow: "Reminder",
      heading: `Please pay your plan fee ${when}`,
      preheader: `Pay ${formatRupees(input.amountDue)} by ${input.dueDate}.`,
    }),
  };
}

/**
 * Sent each morning a live hostel is late and still owes. `alert`, like a resident's overdue fee (EMAIL_SYSTEM.md §0.2), and
 * red only in its label — the heading and the button stay calm, because the
 * owner is late on a bill, not in trouble.
 */
export function planOverdueEmail(input: PlanDueInput): EmailContent {
  return {
    category: "alert",
    subject: `Please pay your hostel plan fee — ${input.hostelName}`,
    html: emailLayout({
      bodyHtml: [
        greeting(input.ownerName),
        paragraph(
          `Your <strong>${escapeHtml(input.planName)}</strong> fee for <strong>${escapeHtml(input.hostelName)}</strong> is late. Please pay now.`,
        ),
        detailsTable([
          { emphasis: true, label: "To pay", value: formatRupees(input.amountDue) },
          { label: "Last date was", value: input.dueDate },
          { label: "Bill no.", value: input.invoiceNumber },
        ]),
        ctaButton(input.payUrl, "Pay now"),
        payOnWebsite(input.payUrl),
        input.attached ? ATTACHED : "",
        smallPrint(ALREADY_PAID),
      ]
        .filter(Boolean)
        .join("\n"),
      eyebrow: "Late",
      heading: "Please pay your plan fee",
      preheader: `${formatRupees(input.amountDue)} is late. Last date was ${input.dueDate}.`,
      urgent: true,
    }),
  };
}

/** Native Branding is ending, or ended and in its three days of grace. To the owner only. */
export function nativeBrandingDueEmail(input: {
  amountDue: number;
  attached?: boolean;
  /** Read only while it has not ended. */
  daysLeft: number;
  ended?: boolean;
  /** Already formatted for reading — see `emailDate`. */
  endsOn: string;
  hostelName: string;
  invoiceNumber: string;
  /** The last day of grace. */
  lastDay: string;
  ownerName?: string;
  payUrl: string;
}): EmailContent {
  const when = input.ended ? "has ended" : `ends ${dueWhen(input.daysLeft)}`;
  const line = input.ended
    ? `Your own name still shows until <strong>${escapeHtml(input.lastDay)}</strong>. If it is not paid by then, your portal and app go back to the ${PLATFORM_NAME} name. Nothing is lost.`
    : "Pay by then and nothing changes for your residents.";

  return {
    category: input.ended ? "alert" : "billing",
    subject: `Native Branding ${when} — ${input.hostelName}`,
    html: emailLayout({
      bodyHtml: [
        greeting(input.ownerName),
        paragraph(`Native Branding for <strong>${escapeHtml(input.hostelName)}</strong> ${when}. ${line}`),
        detailsTable([
          { emphasis: true, label: "To pay", value: formatRupees(input.amountDue) },
          { label: input.ended ? "Ended on" : "Ends on", value: input.endsOn },
          ...(input.ended ? [{ label: "Pay by", value: input.lastDay }] : []),
          { label: "Bill no.", value: input.invoiceNumber },
        ]),
        ctaButton(input.payUrl, "Pay now"),
        payOnWebsite(input.payUrl),
        input.attached ? ATTACHED : "",
        smallPrint(ALREADY_PAID),
      ]
        .filter(Boolean)
        .join("\n"),
      eyebrow: input.ended ? "Ended" : "Reminder",
      heading: `Native Branding ${when}`,
      preheader: `Pay ${formatRupees(input.amountDue)} to keep your own name, address and app.`,
      urgent: Boolean(input.ended),
    }),
  };
}
