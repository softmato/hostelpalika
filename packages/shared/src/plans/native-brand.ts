/**
 * When a Native Brand shows (docs/NATIVE_BRANDING.md §4). Worked out from the dates each
 * time it is asked for, so no job has to run on time. Go's copy is
 * `internal/platform/nativebrand/state.go`; both pass `testdata/vectors/native-brand.json`.
 */
import { bsMonthsEnd, hostelDayEnd } from "../calendar/bs";

/** Days after the end that the brand still shows. They count inside the next period. */
export const NATIVE_GRACE_DAYS = 3;
/** Days after Off when the client's own app only says "We have moved". */
export const NATIVE_ENDED_AFTER_DAYS = 30;

/** Whole rupees. The list price is in the Plans config; what a client agreed is saved on its brand. */
export type NativePrice = { annual: number; halfYearly: number; monthly: number; setup: number };

export const DEFAULT_NATIVE_PRICE: NativePrice = { annual: 100_000, halfYearly: 55_000, monthly: 10_000, setup: 35_000 };

/** `planId` on Native Branding's bills: they buy no plan. */
export const NATIVE_PLAN_ID = "native-branding";
/** Days before the end that the next bill is raised. */
export const NATIVE_RAISE_AHEAD_DAYS = 7;

/** Native Branding's bills. They sit beside the plan's and never block, renew or lapse it. */
export const NATIVE_BILL_KINDS = ["NATIVE_SETUP", "NATIVE"] as const;
/** Every bill that is not about the hostel's plan. An add-on's is: it is paid with the plan. */
export const NOT_PLAN_BILL_KINDS = ["SETUP_FEE", ...NATIVE_BILL_KINDS] as const;

export function isNativeBill(kind: string | null | undefined) {
  return kind === "NATIVE_SETUP" || kind === "NATIVE";
}

export type NativeStage = "LIVE" | "PREVIEW" | "SETUP";
export type NativeState = "ENDED" | "GRACE" | "LIVE" | "OFF" | "PREVIEW" | "SETUP";

export type NativeTerm = {
  /** The last instant of the period paid for; null before the go-live day. */
  end: Date | null;
  /** Our manual switch: off since then, whatever the dates say. */
  offAt: Date | null;
  stage: NativeStage;
};

export type NativeStatus = {
  /** The first instant it is ended; null while nothing has a date yet. */
  endedAt: Date | null;
  /** The last instant of grace; null before the go-live day. */
  graceUntil: Date | null;
  /** The first instant it is (or will be) off; null while nothing has a date yet. */
  offSince: Date | null;
  state: NativeState;
};

const after = (instant: Date) => new Date(instant.getTime() + 1);

export function nativeStatus(term: NativeTerm, now: Date): NativeStatus {
  const live = term.stage === "LIVE";
  const graceUntil = live && term.end ? hostelDayEnd(term.end, NATIVE_GRACE_DAYS) : null;
  const lapses = graceUntil && after(graceUntil);
  const offSince = term.offAt && (!lapses || term.offAt < lapses) ? term.offAt : lapses;

  if (!offSince || !(live ? term.end : term.offAt)) {
    // Live with no end is a broken row: show nothing rather than show it for ever.
    return { endedAt: null, graceUntil, offSince, state: live ? "SETUP" : term.stage };
  }

  const endedAt = after(hostelDayEnd(offSince, NATIVE_ENDED_AFTER_DAYS - 1));
  const state = now >= endedAt ? "ENDED" : now >= offSince ? "OFF" : live && now > term.end! ? "GRACE" : term.stage;

  return { endedAt, graceUntil, offSince, state };
}

/** Whether people see the client's name, logo and colour. Preview is for its testers only. */
export function nativeShows(state: NativeState) {
  return state === "LIVE" || state === "GRACE";
}

/**
 * The period a payment buys. Paid early or in grace, it follows the old one, so no day is
 * lost and grace is never free; paid after that, or for the first time, it starts that day.
 */
export function nativeNextPeriod(end: Date | null, paidAt: Date, months: number) {
  const start = end && paidAt <= hostelDayEnd(end, NATIVE_GRACE_DAYS) ? after(end) : paidAt;

  return { end: bsMonthsEnd(start, months), start };
}

/**
 * Which notice a day calls for: 7, 3 and 1 days before the end, then every day of grace
 * (negative). A day the job missed is caught up on its next run. Null: no notice.
 */
export function nativeNotice(daysToEnd: number) {
  if (daysToEnd > NATIVE_RAISE_AHEAD_DAYS || daysToEnd < -NATIVE_GRACE_DAYS) return null;
  if (daysToEnd > 3) return 7;
  if (daysToEnd > 1) return 3;

  return daysToEnd >= 0 ? 1 : daysToEnd;
}
