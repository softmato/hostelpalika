import { takesOnlineOnly } from "@hostel/constants/payment-ways";

import type { PaymentProfile, ResidentLedger } from "@/lib/admin-manage-api";

export { billTitle } from "@hostel/constants/bill-title";

/** Pure rules behind the desk collect sheet (`components/collect-payment.tsx`). */
export type DeskMethod = "CASH" | "QR" | "ESEWA" | "KHALTI" | "BANK";
/** One bill from the ledger: a month's rent, or (`period: null`) joining charges and old dues. */
export type Bill = Omit<ResidentLedger["months"][number], "period"> & { period: string | null };

export const LABEL: Record<DeskMethod, string> = { BANK: "Bank", CASH: "Cash", ESEWA: "eSewa", KHALTI: "Khalti", QR: "QR" };

/** The success line after Collect / Save: money taken in hand, or a payment recorded. */
export function collectedLine(method: DeskMethod): string {
  return method === "CASH" ? "Cash collected" : `${LABEL[method]} payment saved`;
}

/** Todo E3: Cash, plus only the online methods this hostel has saved. With online payment on, only cash. */
export function deskMethods(profile: PaymentProfile | null): DeskMethod[] {
  if (!profile || takesOnlineOnly(profile.enabledProviders)) return ["CASH"];
  const extra = (kind: string) => profile.extraAccounts.some((account) => account.kind === kind);
  return [
    "CASH" as const,
    ...(profile.staticQrAssetId ? (["QR"] as const) : []),
    ...(profile.esewaId || extra("ESEWA") ? (["ESEWA"] as const) : []),
    ...(profile.khaltiId || extra("KHALTI") ? (["KHALTI"] as const) : []),
    ...(profile.bankAccountNumber || extra("BANK") ? (["BANK"] as const) : []),
  ];
}

/** Todo E1–E2: everything unpaid — joining charges and old dues, then months oldest first. */
export function unpaidBills(ledger: ResidentLedger | null): Bill[] {
  return [
    ...(ledger?.oneOffs ?? []),
    ...[...(ledger?.months ?? [])].sort((a, b) => a.period.localeCompare(b.period)),
  ].filter((bill) => bill.invoiceId && bill.dueAmount - bill.paidAmount > 0);
}

/** What is still owed of a bill's late fine: a payment clears the rent first. */
export function unpaidFine(bill: {
  dueAmount: number;
  lines?: { amount: number; basis: string }[] | null;
  paidAmount: number;
}): number {
  const fine = bill.lines?.find((line) => line.basis === "FINE")?.amount ?? 0;

  return Math.max(Math.min(fine, bill.dueAmount - bill.paidAmount), 0);
}

/**
 * What the sheet ticks when it opens: exactly the bills behind the figure on the
 * row that was tapped — its joining charges and old dues, and every month up to
 * that one — so the sheet's total is the number the reader just saw.
 */
export function firstTicked(bills: readonly Bill[], period: string, oneOffIds: readonly string[]): string[] {
  return bills
    .filter((bill) => (bill.period ? bill.period <= period : oneOffIds.includes(bill.invoiceId!)))
    .map((bill) => bill.invoiceId!);
}

/** Every bill ever raised, newest first. */
export function trailBills(ledger: ResidentLedger): Bill[] {
  return [...ledger.months, ...(ledger.oneOffs ?? [])]
    .filter((bill) => bill.invoiceId)
    .sort((a, b) => (b.dueDate ?? "").localeCompare(a.dueDate ?? ""));
}
