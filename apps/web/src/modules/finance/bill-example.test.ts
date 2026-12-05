import { describe, expect, it } from "vitest";

import { daysAwayExample, leavingMonthExample, noticeExample } from "@/modules/finance/bill-example";

const total = ({ lines }: { lines: { amount: number }[] }) => lines.reduce((sum, line) => sum + line.amount, 0);

describe("Money rules sample bills", () => {
  it("cuts the leaving month only when charged till the day", () => {
    expect(total(leavingMonthExample("FULL_MONTH"))).toBe(12000);
    expect(total(leavingMonthExample("TILL_DAY"))).toBe(4800);
  });

  it("bills every month up to the leaving day, the last only for days stayed", () => {
    const two = noticeExample(15);

    expect(two.leaves).toBe("Poush 10");
    expect(two.lines.map((line) => line.amount)).toEqual([12000, 4000]);
    expect(noticeExample(0).lines.map((line) => line.amount)).toEqual([10000]);
    expect(noticeExample(5).why).toBeNull();
    expect(noticeExample(2, "months").lines.map((line) => line.amount)).toEqual([12000, 12000, 10000]);
    expect(noticeExample(6, "months").leaves).toBe("Jestha 25");
  });

  it("takes days away off by the rule", () => {
    const rule = { enabled: true, foodPerDay: 150, minDays: 3, mode: "FOOD" as const };

    expect(total(daysAwayExample(rule))).toBe(11100);
    expect(total(daysAwayExample({ ...rule, mode: "FULL_DAY" }))).toBe(9600);
    expect(total(daysAwayExample({ ...rule, enabled: false }))).toBe(12000);
  });
});
