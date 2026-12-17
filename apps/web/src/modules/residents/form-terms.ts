import { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { addBsMonths, bsPeriodBounds, bsPeriodOf, formatBsDayRange, hostelCalendarDay, hostelToday } from "@/lib/hostel-day";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { computeInvoiceAmount, discountRent } from "@/modules/finance/fee-schedule.service";
import { getRentConcession } from "@/modules/finance/rent-concession.service";
import { monthLabel, unpaidMonths } from "@/modules/residents/existing-residents-check";
import { type IntakeQuote, raiseAdmissionInvoice } from "@/modules/residents/resident-intake.service";
import type { formTermsSchema } from "@/modules/residents/form-terms.validation";
import type { z } from "zod";

export type FormTerms = z.infer<typeof formTermsSchema> & { billFrom?: Date | null };

/** Nil when none of it was sent: an older app adding through this route keeps its old behaviour. */
export function pickTerms(input: FormTerms): FormTerms | null {
  const sent =
    input.paidThrough !== undefined ||
    input.rentOverride !== undefined ||
    input.billDeposit !== undefined ||
    input.admissionFee !== undefined;

  return sent ? input : null;
}

/**
 * "Rent paid up to this day" as billing reads it: the last whole month paid
 * (`paidTill`) and, when the day is mid-month, the first day still owed
 * (`billFrom`). Paid to a month's last day pays that month.
 */
export function paidThroughTerms(paidThrough: Date): { billFrom: Date | null; paidTill: string } {
  const day = hostelCalendarDay(paidThrough);
  const period = bsPeriodOf(day);
  const { lastDay } = bsPeriodBounds(period);

  if (day >= lastDay) return { billFrom: null, paidTill: period };

  return {
    billFrom: new Date(day.getTime() + 24 * 60 * 60 * 1000),
    paidTill: addBsMonths(period, -1),
  };
}

export type RentDueMonth = { amount: number; dayRange: string | null; label: string; period: string; prorated: boolean };

/**
 * What billing will raise when someone paid up to `paidThrough` is added today:
 * every month after it up to this one, the part month prorated, each at that
 * month's concession — the billing run's own arithmetic.
 */
export async function rentDueFor(
  hostelId: Types.ObjectId | string,
  rent: number,
  paidThrough: Date,
): Promise<RentDueMonth[]> {
  const { billFrom, paidTill } = paidThroughTerms(paidThrough);
  const months: RentDueMonth[] = [];

  for (const period of unpaidMonths(paidTill, bsPeriodOf(new Date()))) {
    const bounds = bsPeriodBounds(period);
    const { percentOff } = await getRentConcession(hostelId, period);
    const charge = computeInvoiceAmount(discountRent(rent, percentOff), billFrom, null, period, bounds);

    if (charge.amount <= 0) continue;

    const prorated = charge.prorationBasis !== null;

    months.push({
      amount: charge.amount,
      dayRange: prorated && billFrom ? formatBsDayRange(billFrom, bounds.lastDay) || null : null,
      label: monthLabel(period),
      period,
      prorated,
    });
  }

  return months;
}

/**
 * Bills what staff switched on for someone already living here: the admission
 * fee and/or the deposit, as one joining invoice. A deposit left off the bill
 * stays on the resident as collected, and the finance trail says who chose that.
 */
export async function joiningForExisting(
  hostelId: Types.ObjectId,
  residentId: string,
  deposit: number,
  terms: FormTerms,
  principal: ApiPrincipal,
) {
  const billDeposit = Boolean(terms.billDeposit) && deposit > 0;
  const admission = terms.admissionFee ?? 0;

  if (!billDeposit && deposit > 0) {
    await auditFinanceAction(principal, {
      action: "RESIDENT_DEPOSIT_RECORDED",
      amountAfter: deposit,
      amountBefore: 0,
      entityId: new Types.ObjectId(residentId),
      entityType: "Resident",
      hostelId,
      reason: "Collected before HostelPalika — not billed",
      source: "RESIDENT_INTAKE",
    }).catch(() => undefined);
  }

  const quote = {
    admissionFee: admission,
    admissionPayable: admission,
    bedType: null,
    currency: "NPR",
    depositAmount: billDeposit ? deposit : 0,
    feeScheduleId: null,
    firstMonth: null,
    monthlyRent: null,
    referral: { applied: false, code: null, discount: 0, reason: null },
    rentBasis: "UNPRICED",
    roomType: "",
  } satisfies IntakeQuote;

  return raiseAdmissionInvoice({
    dueDate: hostelToday(),
    hostelId,
    principal,
    quote,
    reason: terms.feeReason ?? null,
    residentId: new Types.ObjectId(residentId),
  });
}
