/**
 * The name of a bill, the same on the web and in the app: its month; or, for one
 * with no month, "Joining charges" (admission fee with deposit) or what its one
 * line says ("Security deposit", "Old dues").
 */
export function billTitle(
  bill: { lines?: { amount: number; description: string }[] | null; period?: string | null },
  period: (key: string) => string,
): string {
  if (bill.period) return period(bill.period);

  const names = (bill.lines ?? []).filter((line) => line.amount > 0).map((line) => line.description);

  return names.length > 1 && names.some((name) => /^(Admission fee|Form fee|Security deposit)/.test(name))
    ? "Joining charges"
    : names.join(" + ") || "Other charges";
}
