/**
 * A per-day stay's nights in a BS month (docs/PLANS_BRANCHES_SHORT_STAYS.md
 * Phase F): check-in to the night before check-out, a same-day check-out is one
 * night. Go twin: server/internal/modules/finance/stay_test.go (same cases).
 */
import { describe, expect, it } from "vitest";

import { fromBs } from "@hostel/shared/calendar/bs";

import { periodBounds, stayNights } from "./fee-schedule.service";

const poush = (day: number) => fromBs({ day, month: 9, year: 2083 });
const magh = (day: number) => fromBs({ day, month: 10, year: 2083 });
const POUSH = periodBounds("2083-09");
const MAGH = periodBounds("2083-10");

const nights = (moveInDate: Date, moveOutDate: Date | null, span = POUSH) =>
  stayNights({ moveInDate, moveOutDate }, span)?.nights ?? 0;

describe("stayNights", () => {
  it("counts check-in to the night before check-out", () => {
    expect(nights(poush(2), poush(5))).toBe(3);
  });

  it("charges a same-day check-out one night", () => {
    expect(nights(poush(2), poush(2))).toBe(1);
  });

  it("splits a stay across two months at the month's end", () => {
    const daysInPoush = Math.round((POUSH.lastDay.getTime() - POUSH.start.getTime()) / 86_400_000) + 1;
    expect(nights(poush(daysInPoush - 1), magh(3))).toBe(2);
    expect(nights(poush(daysInPoush - 1), magh(3), MAGH)).toBe(2);
  });

  it("has no night in a month the stay never reaches", () => {
    expect(stayNights({ moveInDate: poush(2), moveOutDate: poush(5) }, MAGH)).toBeNull();
  });

  it("runs to the month's end with no check-out", () => {
    const daysInPoush = Math.round((POUSH.lastDay.getTime() - POUSH.start.getTime()) / 86_400_000) + 1;
    expect(nights(poush(10), null)).toBe(daysInPoush - 9);
  });
});
