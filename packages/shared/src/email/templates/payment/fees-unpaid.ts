import {
  ctaButton,
  emailDate,
  emailLayout,
  escapeHtml,
  listTable,
  monthName,
  paragraph,
  type EmailContent,
} from "../layout";

const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-US")}`;

/**
 * The one reminder of the week, for a resident with several unpaid bills.
 * `late` is whether one of them is past its day. Go: `FeesUnpaid`.
 */
export function feesUnpaidEmail(input: {
  bills: { amount: number; dueDate: Date; month?: string | null }[];
  hostelName: string;
  late: boolean;
  paymentsUrl: string;
  residentName: string;
}): EmailContent {
  const { bills, late } = input;
  const sum = bills.reduce((total, bill) => total + bill.amount, 0);

  return {
    category: late ? "alert" : "billing",
    subject: `Please pay your hostel fees — ${bills.length} unpaid bills · ${input.hostelName}`,
    html: emailLayout({
      heading: late ? "Your hostel fees are late" : "Please pay your hostel fees soon",
      urgent: late,
      bodyHtml: [
        paragraph(
          `Hi ${escapeHtml(input.residentName)}, you have <strong>${bills.length} unpaid bills</strong> at ${escapeHtml(input.hostelName)}.`,
        ),
        listTable(
          [{ label: "Month" }, { label: "Pay by" }, { align: "right", label: "To pay" }],
          bills.map((bill) => [
            monthName(bill.month) || "Other",
            emailDate(bill.dueDate) ?? "",
            rupees(bill.amount),
          ]),
          ["Total", "", rupees(sum)],
        ),
        paragraph(
          "Already paid? Send a photo of the payment so the hostel can check it.",
        ),
        ctaButton(input.paymentsUrl, "Send payment photo"),
      ].join("\n"),
    }),
  };
}
