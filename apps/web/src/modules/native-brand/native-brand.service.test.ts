import { readFileSync } from "node:fs";
import path from "node:path";

import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ fail: false, rows: [] as unknown[], stored: {} as Record<string, unknown> }));

const found = (value: () => unknown) => ({ lean: async () => value(), select: () => ({ lean: async () => value() }) });

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@/modules/billing/billing-hostel", () => ({ billingHostelId: async (id: unknown) => id }));
vi.mock("@/modules/platform-config/site-config.service", () => ({
  getSiteConfigSection: async () => ({ plans: [{ id: "max", name: "Max" }], services: [{ plan: "max", slug: "public-page-branding" }] }),
}));
vi.mock("@/modules/residents/resident-notify", () => ({}));
vi.mock("@/modules/notifications/notification.service", () => ({}));
vi.mock("@hostel/db/models/HostelSubscription", () => ({ HostelSubscriptionModel: { findOne: () => found(() => null) } }));
vi.mock("@hostel/db/models/HostelSettings", () => ({ HostelSettingsModel: { findOne: () => found(() => ({ branding: db.stored })) } }));
vi.mock("@hostel/db/models/NativeBrand", () => ({
  NativeBrandModel: {
    find: () =>
      found(() => {
        if (db.fail) throw new Error("database is away");

        return db.rows;
      }),
  },
}));

import type { ApiPrincipal } from "@/lib/api-auth";
import { hostelServiceUnlocked } from "@/modules/billing/plan-limits";
import { brandingForHostel, brandingForReader } from "@/modules/hostels/hostel-branding.service";
import {
  forgetNativeBrands,
  nativeBrandAtHost,
  nativeBrandOfApp,
  type NativeBrandRow,
  publicBrand,
} from "@/modules/native-brand/native-brand.service";
import { hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";

const hostelId = new Types.ObjectId();
const tester = new Types.ObjectId();
const DAY = 86_400_000;

function row(part: Partial<NativeBrandRow>): NativeBrandRow {
  return {
    android: { package: "com.softmato.wow", storeUrl: null },
    brand: { color: "#7a1f2b", logoUrl: "https://files.test/wow.png", name: "Wow Residency", shortName: "", supportEmail: "" },
    hostelId,
    period: { end: new Date(Date.now() + 10 * DAY) },
    slug: "wow",
    stage: "LIVE",
    testers: [tester],
    web: { host: "portal.wow.test", status: "ACTIVE" },
    ...part,
  };
}

const reader = (userId: string) => ({ hostelIds: [hostelId.toString()], role: "RESIDENT", userId }) as unknown as ApiPrincipal;

beforeEach(() => {
  db.fail = false;
  db.stored = {};
  forgetNativeBrands();
});

describe("a brand's address", () => {
  it("is found by host or app, and nothing else is", async () => {
    db.rows = [row({})];

    expect((await nativeBrandAtHost("PORTAL.wow.test:443"))?.slug).toBe("wow");
    expect((await nativeBrandOfApp("com.softmato.wow"))?.slug).toBe("wow");
    expect(await nativeBrandAtHost("other.test")).toBeNull();
    expect(await nativeBrandAtHost("")).toBeNull();
    expect(await nativeBrandOfApp("")).toBeNull();
  });

  it("answers on our own addresses without the database", async () => {
    db.fail = true;
    for (const ours of ["hostelpalika.com", "www.hostelpalika.com", "HostelPalika.softmato.com", "localhost:3000", "127.0.0.1:3300"]) {
      expect(await nativeBrandAtHost(ours)).toBeNull();
    }
    await expect(nativeBrandAtHost("demo-residency.hostelpalika.com")).rejects.toThrow();
  });

  it("keeps the last good answer when the database is away", async () => {
    db.rows = [row({})];
    await nativeBrandAtHost("portal.wow.test");
    db.fail = true;
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    try {
      expect((await nativeBrandAtHost("portal.wow.test"))?.slug).toBe("wow");
    } finally {
      vi.useRealTimers();
    }
  });
});

/** The same cases as Go's `nativebranding.TestNativeBranding`. */
describe("what anyone may read", () => {
  it("hides a brand that is being set up or in Preview, except from its testers", () => {
    expect(publicBrand(null)).toBeNull();
    expect(publicBrand(row({ stage: "SETUP" }))).toBeNull();
    expect(publicBrand(row({ stage: "PREVIEW" }))).toEqual({ brand: null, host: "portal.wow.test", state: "PREVIEW" });
    expect(publicBrand(row({ stage: "PREVIEW" }), new Types.ObjectId().toString())?.brand).toBeNull();
    expect(publicBrand(row({ stage: "PREVIEW" }), tester.toString())?.brand?.name).toBe("Wow Residency");
  });

  it("tells Android which app opens the links, in Preview too, once a certificate is known", () => {
    const app = { certificates: ["AA:BB"], package: "com.softmato.wow" };
    expect(publicBrand(row({ android: app, stage: "PREVIEW" }))).toEqual({ androidApp: app, brand: null, host: "portal.wow.test", state: "PREVIEW" });
    expect(publicBrand(row({ android: { ...app, certificates: [] } }))).not.toHaveProperty("androidApp");
  });

  it("shows only public fields, calls grace live, and once off only the address that works", () => {
    expect(publicBrand(row({}))).toEqual({
      brand: {
        androidUrl: null,
        color: "#7a1f2b",
        host: "portal.wow.test",
        iconUrl: null,
        iosUrl: null,
        logoUrl: "https://files.test/wow.png",
        name: "Wow Residency",
        shortName: "Wow Residency",
        supportEmail: null,
        supportPhone: null,
      },
      host: "portal.wow.test",
      state: "LIVE",
    });
    expect(publicBrand(row({ web: { host: "portal.wow.test", status: "PENDING" } }))?.brand?.host).toBeNull();
    expect(publicBrand(row({ period: { end: new Date(Date.now() - DAY) } }))?.state).toBe("LIVE");
    expect(publicBrand(row({ period: { end: new Date(Date.now() - 5 * DAY) } }))).toEqual({ brand: null, host: "portal.wow.test", state: "OFF" });
    expect(publicBrand(row({ offAt: new Date() }), tester.toString())).toEqual({ brand: null, host: "portal.wow.test", state: "OFF" });
    expect(publicBrand(row({ offAt: new Date(), web: { host: "portal.wow.test", status: "PENDING" } }))).toEqual({ brand: null, state: "OFF" });
  });
});

describe("Native Branding includes Custom Branding", () => {
  it("dresses a hostel with no plan while it shows, and stops when off", async () => {
    db.rows = [row({})];
    expect(await hostelServiceUnlocked(hostelId, "public-page-branding")).toBe(true);
    expect(await hostelServiceUnlocked(hostelId, "some-other-service")).toBe(false);
    expect(await brandingForHostel(hostelId)).toEqual({ logoUrl: "https://files.test/wow.png", name: "Wow Residency", theme: "#7a1f2b" });

    db.rows = [row({ offAt: new Date() })];
    forgetNativeBrands();
    expect(await hostelServiceUnlocked(hostelId, "public-page-branding")).toBe(false);
    expect(await brandingForHostel(hostelId)).toBeNull();
  });

  it("in Preview dresses its testers' screens, never the mail", async () => {
    db.rows = [row({ stage: "PREVIEW" })];
    expect((await brandingForReader(reader(tester.toString())))?.name).toBe("Wow Residency");
    expect(await brandingForReader(reader(new Types.ObjectId().toString()))).toBeNull();
    expect(await brandingForHostel(hostelId)).toBeNull();
  });
});

describe("a client's own colour", () => {
  const vectors = JSON.parse(
    readFileSync(path.resolve(__dirname, "../../../../../server/testdata/vectors/brand-colors.json"), "utf8"),
  ) as Array<{ color: string; nearest: string; theme: { dark: unknown; light: unknown } }>;

  /** The cases Go's papers pass too (`nativebrand.TestColorVectors`). */
  it.each(vectors)("$color", ({ color, nearest, theme }) => {
    expect(readableBrandColor(color)).toBe(nearest);
    expect(hostelTheme(color)).toMatchObject({ id: color, ...theme });
  });

  it("leaves the six themes and unknown ids as they were", () => {
    expect(hostelTheme("himal").light.accent).toBe("#1d5fd6");
    expect(hostelTheme("#XYZ").id).toBe("palika");
    expect(hostelTheme(null).id).toBe("palika");
  });
});
