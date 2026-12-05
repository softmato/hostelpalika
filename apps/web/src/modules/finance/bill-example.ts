/**
 * The sample bills under each rule on Money rules: one made-up resident, worked
 * out with the billing run's own arithmetic. Pure, so the page can redraw them
 * as a rule is toggled, before it is saved.
 */
import { perDayOff, prorate } from "@/modules/finance/money";

export const SAMPLE_RENT = 12_000;
export const SAMPLE_MONTH = 30;
const LEAVING_DAY = 12;
const ASKING_DAY = 25;
/** Sample months, long enough for the longest notice (6 months from day 25). */
const MONTHS = ["Mangsir", "Poush", "Magh", "Falgun", "Chaitra", "Baisakh", "Jestha"];
const DAYS_AWAY = 6;

export type BillLine = { amount: number; hint?: string; label: string };

const rent = (days: number, label = "Room rent"): BillLine => ({
  amount: prorate(SAMPLE_RENT, days, SAMPLE_MONTH),
  hint: days >= SAMPLE_MONTH ? "Whole month" : `${days} of ${SAMPLE_MONTH} days`,
  label,
});

export function leavingMonthExample(charge: "FULL_MONTH" | "TILL_DAY") {
  return {
    lines: [rent(charge === "FULL_MONTH" ? SAMPLE_MONTH : LEAVING_DAY)],
    note: `Leaves on day ${LEAVING_DAY}.`,
  };
}

/**
 * A resident who tells the hostel late in one month and picks the earliest day
 * allowed: every month up to that day gets its bill, the last one only for the
 * days stayed.
 */
export function noticeExample(count: number, unit: "days" | "months" = "days") {
  const n = Math.min(unit === "months" ? 6 : 90, Math.max(0, Math.floor(count) || 0));
  const last = ASKING_DAY + n * (unit === "months" ? SAMPLE_MONTH : 1);
  const lines: BillLine[] = [];

  for (let left = last, month = 0; left > 0; left -= SAMPLE_MONTH, month += 1) {
    const days = Math.min(left, SAMPLE_MONTH);

    lines.push({
      ...rent(days, `${MONTHS[month]} bill`),
      hint: days === SAMPLE_MONTH ? "Whole month" : `Only days 1–${days}: ${days} of ${SAMPLE_MONTH}`,
    });
  }

  const endMonth = MONTHS[lines.length - 1];
  const endDay = ((last - 1) % SAMPLE_MONTH) + 1;
  const leaves = `${endMonth} ${endDay}`;
  const word = unit === "months" ? "month" : "day";

  return {
    leaves,
    lines,
    timeline: [
      { what: "Resident tells you in the app", when: `${MONTHS[0]} ${ASKING_DAY}` },
      { what: n === 0 ? "No notice needed" : "The least notice you ask for", when: `${n} ${word}${n === 1 ? "" : "s"}` },
      { what: "Earliest day they can leave. Rent stops here.", when: leaves },
    ],
    why:
      endDay === SAMPLE_MONTH
        ? null
        : `${endMonth} is smaller because they stay only ${endDay} of its ${SAMPLE_MONTH} days.`,
  };
}

export function daysAwayExample(rule: { enabled: boolean; foodPerDay: number; minDays: number; mode: "FOOD" | "FULL_DAY" }) {
  const days = Math.min(SAMPLE_MONTH, Math.max(DAYS_AWAY, rule.minDays));
  const lines = [rent(SAMPLE_MONTH)];

  if (!rule.enabled) return { lines, note: `Away ${days} days. Nothing comes off.` };

  const perDay = perDayOff(rule, SAMPLE_RENT, SAMPLE_MONTH);

  lines.push({
    amount: -Math.round(perDay * days),
    hint: `${days} days × NPR ${Math.round(perDay).toLocaleString("en-IN")} ${rule.mode === "FOOD" ? "food" : "rent"}`,
    label: "Days away",
  });

  return {
    lines,
    note: rule.minDays > 1 ? `Away ${days} days. Under ${rule.minDays} days, nothing comes off.` : `Away ${days} days.`,
  };
}
