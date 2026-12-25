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
  type NativePackage,
  nativePackageFile,
  nativePackagePrice,
  type NativePrice,
  nativeStatus,
  type NativeStage,
  readNativePackageFile,
} from "@hostel/shared/plans/native-brand";
import { nativeGuide, nativeStepsOf } from "@hostel/shared/plans/native-guide";

/** The cases Go passes too (`plans.TestNativeBrandVectors`), written by hand from the plan. */
const vectors = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../../../../server/testdata/vectors/native-brand.json"), "utf8"),
) as {
  list: NativeList;
  packages: Array<{ address?: "ours"; cycle?: "annual" | "halfYearly" | "monthly"; lead?: string; name: string; parts: string[] | null; price: NativePrice }>;
  periods: Array<{ end: string | null; months: number; name: string; newEnd: string; paidAt: string; start: string }>;
  status: Array<Record<"endedAt" | "end" | "graceUntil" | "offAt" | "offSince", string | null> & { payBy?: string | null; name: string; now: string; stage: NativeStage; state: string }>;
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
    expect(nativeStatus({ end: nepal(row.end), offAt: nepal(row.offAt), payBy: row.payBy ? nepal(row.payBy) : null, stage: row.stage }, nepal(row.now))).toEqual({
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
  it.each(vectors.packages)("$name", ({ address, cycle, lead, parts, price }) => {
    expect(nativePackagePrice(vectors.list, parts, address)).toEqual(price);
    if (cycle && parts) expect(nativeLeadPackage(vectors.list, parts, cycle, address ?? "own")).toBe(lead);
  });

  it("ships the list the cases are about", () => expect(DEFAULT_NATIVE_PRICE).toEqual(vectors.list));
});

describe("the setup guide", () => {
  const owner = readFileSync(path.resolve(__dirname, "../../../../../server/internal/modules/nativebranding/owner.go"), "utf8");
  const server = [...owner.matchAll(/^\t\t\{Key: "(\w+)", Done:/gm)].map(([, key]) => key);

  it("explains every step the server counts, in its order", () => expect(nativeGuide().map((step) => step.key)).toEqual(server));

  it("fills in the client's own names, and leaves out what it did not buy", () => {
    const steps = nativeStepsOf(nativeGuide("wow"), ["webApp"]);
    expect(steps.map((step) => step.key)).not.toContain("firebase");
    expect(JSON.stringify(nativeGuide("wow"))).toContain("WOW_GOOGLE_SERVICES");
    expect(JSON.stringify(nativeGuide("wow"))).not.toMatch(/\{client\}/i);
  });
});

describe("a package as a file", () => {
  const built: NativePackage = { address: "ours", color: "#7b1e2b", cycle: "annual", name: "Ekta Girls Hostel", parts: ["webApp", "mail"] };
  const file = nativePackageFile(built);
  const edited = (change: object) => readNativePackageFile(JSON.stringify({ ...JSON.parse(file.text), ...change }));

  it("comes back as it was built", () => {
    expect(file.name).toBe("ekta-girls-hostel-native-branding.json");
    expect(readNativePackageFile(file.text)).toEqual(built);
    expect(nativePackageFile({ ...built, name: "एकता" }).name).toBe("hostel-native-branding.json");
  });

  it("carries the logo and the icon, and only as pictures", () => {
    const at = "https://files.example.com/native-pictures/0b0e4f0a-5a0c-4d6e-8f3a-2f1f6f0f9c11";
    const logo = { id: "6d1e0000000000000000000a", url: `${at}.webp` }, icon = { id: "6d1e0000000000000000000b", url: `${at}.png` };
    expect(readNativePackageFile(nativePackageFile({ ...built, icon, logo }).text)).toEqual({ ...built, icon, logo });
    expect(nativePackageFile({ ...built, logo: { ...logo, token: "secret" } as typeof logo }).text).not.toContain("secret");
    for (const url of ["https://example.com/a.png", "javascript:alert(1)//native-pictures/", `${at}.svg`, `${at}.png?x=1`, at.replace("https", "http") + ".png", 5]) expect(edited({ logo: { ...logo, url } })).toEqual(built);
    for (const bad of [logo.url, { url: logo.url }, { ...logo, id: "1" }, null, 5]) expect(edited({ logo: bad })).toEqual(built);
  });

  it("takes nothing else from a file somebody changed", () => {
    expect(edited({ parts: ["mail", "free", "mail"], price: 1 })).toEqual({ ...built, parts: ["mail"] });
    expect(edited({ name: "x".repeat(200) })?.name).toHaveLength(40);
    for (const bad of [{ kind: "other" }, { color: "red" }, { address: "mars" }, { cycle: "toString" }, { parts: "all" }, { name: 5 }]) expect(edited(bad)).toBeNull();
    for (const text of ["", "null", "[]", "not json"]) expect(readNativePackageFile(text)).toBeNull();
  });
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
