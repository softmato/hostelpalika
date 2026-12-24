import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ brands: vi.fn() }));

vi.mock("@/modules/native-brand/native-brand.service", () => ({
  brandFamily: async (main: string) => new Set([main, `${main}-branch`]),
  nativeBrands: mocks.brands,
  nativeBrandShowsTo: (row: { shows: boolean | string }, reader: string) => row.shows === true || row.shows === reader,
}));

import { oneAppPerPhone } from "@/modules/notifications/client-devices";

/** Go: `TestOneApp`, the same cases. */
const phone = (token: string, client?: string, deviceId?: string, userId = "ana") => ({ client, deviceId, platform: "ANDROID", token, userId });
const browser = (token: string, client?: string) => ({ client, platform: "WEB", token, userId: "ana" });

const rings = async (devices: ReturnType<typeof phone | typeof browser>[], message: { category?: string; hostelId?: string; priority?: string } = { hostelId: "wow" }) =>
  (await oneAppPerPhone(devices, { category: "NOTICE", ...message })).map(({ token }) => token);

describe("oneAppPerPhone", () => {
  beforeEach(() => mocks.brands.mockResolvedValue([{ hostelId: "wow", shows: true, slug: "wow" }, { hostelId: "gone", shows: false, slug: "gone" }, { hostelId: "soon", shows: "ana", slug: "soon" }]));

  it("reads no brand when nobody has a client's app", async () => {
    expect(await rings([phone("a"), phone("b")])).toEqual(["a", "b"]);
    expect(mocks.brands).not.toHaveBeenCalled();
  });

  it("rings the hostel's own app for its message, also from a branch, and ours for the rest", async () => {
    const both = [phone("ours", undefined, "A15"), phone("theirs", "wow", "A15")];

    expect(await rings(both)).toEqual(["theirs"]);
    expect(await rings(both, { hostelId: "wow-branch" })).toEqual(["theirs"]);
    expect(await rings(both, { hostelId: "other" })).toEqual(["ours"]);
    expect(await rings(both, {})).toEqual(["ours"]);
  });

  it("rings every phone once, and does not count another person's", async () => {
    expect(await rings([phone("old", undefined, "A15"), phone("theirs", "wow", "Pixel"), phone("bo", undefined, "Pixel", "bo")])).toEqual(["old", "theirs", "bo"]);
    // An install that does not say its model yet is taken for the same phone.
    expect(await rings([phone("old"), phone("theirs", "wow", "Pixel")])).toEqual(["theirs"]);
  });

  it("rings every browser: two computers can look the same", async () => {
    expect(await rings([browser("ours"), browser("theirs", "wow"), phone("phone", undefined, "A15")])).toEqual(["ours", "theirs", "phone"]);
    expect(await rings([browser("ours"), browser("theirs", "wow")], { hostelId: "other" })).toEqual(["ours"]);
  });

  it("rings both apps for an urgent message: the hostel's may have been removed", async () => {
    const both = [phone("ours", undefined, "A15"), phone("theirs", "wow", "A15")];

    for (const urgent of [{ category: "SOS" }, { category: "URGENT" }, { priority: "URGENT" }, { priority: "HIGH" }]) {
      expect(await rings(both, { hostelId: "wow", ...urgent })).toEqual(["ours", "theirs"]);
    }
    expect(await rings(both, { hostelId: "wow", priority: "NORMAL" })).toEqual(["theirs"]);
    expect(await rings(both, { category: "SOS", hostelId: "other" })).toEqual(["ours"]);
  });

  it("uses the app that is there, but never for another hostel or for our own news", async () => {
    const only = [phone("theirs", "wow", "A15")];

    expect(await rings(only, { category: "ACCOUNT", hostelId: undefined })).toEqual(["theirs"]);
    expect(await rings(only, { category: "PLATFORM", hostelId: undefined })).toEqual([]);
    expect(await rings(only, { hostelId: "other" })).toEqual([]);
  });

  it("switched off, their app is one of ours; in Preview it is theirs for a tester", async () => {
    expect(await rings([phone("theirs", "gone", "A15")], { hostelId: "gone" })).toEqual(["theirs"]);
    expect(await rings([phone("ours", undefined, "A15"), phone("theirs", "gone", "A15")], { hostelId: "gone" })).toEqual(["ours"]);
    expect(await rings([phone("ours", undefined, "A15"), phone("theirs", "soon", "A15")], { hostelId: "soon" })).toEqual(["theirs"]);
  });
});
