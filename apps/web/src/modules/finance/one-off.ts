import { hostelPeriodOf } from "@/lib/hostel-day";

/**
 * A one-off is a bill with no month: admission fee and deposit, or old dues. The
 * Payments list and its month strip used to skip them, so a joining bill was owed
 * and nobody at the hostel could see or collect it (2026-12-13). Go twin:
 * `server/internal/modules/finance/oneoff.go`.
 */
type OneOff = { createdAt?: Date; dueAmount: number; dueDate?: Date; paidAmount: number; status: string };

/** A bill somebody still has to deal with. */
export const unfinished = (status: string) =>
  ["UNPAID", "OVERDUE", "PENDING_PROOF", "PARTIAL"].includes(status);

/**
 * What a one-off adds to a month's list, or null when it does not belong there:
 * all of it in the month it was raised, and in the current month whatever is left
 * of it until it is paid, so no payment is counted in two months.
 */
export function oneOffIn(
  invoice: OneOff,
  period: string,
  current: string,
): { due: number; paid: number } | null {
  const at = invoice.createdAt ?? invoice.dueDate;
  const raised = at ? hostelPeriodOf(at) : "";

  if (raised === period) return { due: invoice.dueAmount, paid: invoice.paidAmount };
  if (period === current && raised < current && unfinished(invoice.status)) {
    return { due: Math.max(invoice.dueAmount - invoice.paidAmount, 0), paid: 0 };
  }

  return null;
}

/** Most urgent first: one word for a resident holding several bills. */
const STATUS_ORDER = ["OVERDUE", "PARTIAL", "UNPAID", "PENDING_PROOF", "NOT_BILLED", "PAID", "WRITTEN_OFF"];

export const worstStatus = (a: string, b: string) =>
  STATUS_ORDER.find((status) => a === status || b === status) ?? a;
