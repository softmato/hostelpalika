import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { fromBs, HOSTEL_UTC_OFFSET_MINUTES } from "@hostel/shared/calendar/bs";
import {
  DEFAULT_NATIVE_PRICE,
  nativeCanGoLive,
  nativeLeadPackage,
  type NativeList,
  nativeNextPeriod,
  nativePackagePrice,
  type NativePrice,
  nativeStatus,
  type NativeStage,
} from "@hostel/shared/plans/native-brand";

/** The cases Go passes too (`plans.TestNativeBrandVectors`), written by hand from the plan. */
const vectors = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../../../../server/testdata/vectors/native-brand.json"), "utf8"),
) as {
  list: NativeList;
  packages: Array<{ cycle?: "annual" | "halfYearly" | "monthly"; lead?: string; name: string; parts: string[] | null; price: NativePrice }>;
  periods: Array<{ end: string | null; months: number; name: string; newEnd: string; paidAt: string; start: string }>;
  status: Array<Record<"endedAt" | "end" | "graceUntil" | "offAt" | "offSince", string | null> & { name: string; now: string; stage: NativeStage; state: string }>;
};

/** "2083-10-15 23:59:59.999": a BS date and a Nepal time. */
function nepal(value: string): Date;
function nepal(value: string | null): Date | null;
function nepal(value: string | null) {
  if (!value) return null;
  const [year, month, day, hour, minute, second = 0] = value.split(/[- :]/).map(Number);

  return new Date(
    fromBs({ day: day!, month: month!, year: year! }).getTime() +
      (hour! * 60 + minute! - HOSTEL_UTC_OFFSET_MINUTES) * 60_000 +
      Math.round(second * 1000),
  );
}

describe("native brand state", () => {
  it.each(vectors.status)("$name", (row) => {
    expect(nativeStatus({ end: nepal(row.end), offAt: nepal(row.offAt), stage: row.stage }, nepal(row.now))).toEqual({
      endedAt: nepal(row.endedAt),
      graceUntil: nepal(row.graceUntil),
      offSince: nepal(row.offSince),
      state: row.state,
    });
  });
});

describe("the period a payment buys", () => {
  it.each(vectors.periods)("$name", (row) => {
    expect(nativeNextPeriod(nepal(row.end), nepal(row.paidAt), row.months)).toEqual({
      end: nepal(row.newEnd),
      start: nepal(row.start),
    });
  });
});

describe("what a package costs", () => {
  it.each(vectors.packages)("$name", ({ cycle, lead, parts, price }) => {
    expect(nativePackagePrice(vectors.list, parts)).toEqual(price);
    if (cycle && parts) expect(nativeLeadPackage(vectors.list, parts, cycle)).toBe(lead);
  });

  it("ships the list the cases are about", () => expect(DEFAULT_NATIVE_PRICE).toEqual(vectors.list));
});

describe("whether a package may go live", () => {
  const steps = (keys: Record<string, boolean>) => Object.entries(keys).map(([key, done]) => ({ done, key }));

  it("waits for the address in every package, and for the mail domain only when it has one", () => {
    expect(nativeCanGoLive(steps({ address: true, mail: true, store: false }))).toBe(true);
    expect(nativeCanGoLive(steps({ address: true, mail: false }))).toBe(false);
    expect(nativeCanGoLive(steps({ address: true }))).toBe(true); // mail from us
    expect(nativeCanGoLive(steps({ address: false }))).toBe(false);
  });
});
