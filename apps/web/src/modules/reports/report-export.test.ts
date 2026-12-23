import { describe, expect, it } from "vitest";

import { checkInMonths } from "@/modules/reports/report-export.service";

describe("checkInMonths", () => {
  // 20 Aug and 10 Sep 2026 are both Bhadra 2083, whatever their English month; 20 Sep is Aswin.
  it("counts check-ins by Nepali month", () => {
    const on = (day: string) => new Date(`${day}T06:00:00.000Z`);

    expect(
      checkInMonths([
        { _id: null, count: 1 },
        { _id: on("2026-08-20"), count: 2 },
        { _id: on("2026-09-10"), count: 3 },
        { _id: on("2026-09-20"), count: 1 },
      ]),
    ).toEqual([
      { count: 1, month: "Unknown" },
      { count: 5, month: "Bhadra 2083" },
      { count: 1, month: "Aswin 2083" },
    ]);
  });
});
