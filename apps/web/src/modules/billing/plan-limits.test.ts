import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  planId: "pro" as string | null,
  residents: 0,
  trialEndsAt: null as Date | null,
}));

const lean = <T>(value: () => T) => ({ select: () => ({ lean: async () => value() }) });

vi.mock("@hostel/db/models/HostelSubscription", () => ({
  HostelSubscriptionModel: {
    findOne: () =>
      lean(() =>
        mocks.planId || mocks.trialEndsAt
          ? { currentPeriodEnd: new Date(Date.now() + 86_400_000), planId: mocks.planId, trialEndsAt: mocks.trialEndsAt }
          : null,
      ),
  },
}));
vi.mock("@hostel/db/models/Resident", () => ({
  ResidentModel: { countDocuments: async () => mocks.residents },
}));
vi.mock("@hostel/db/models/Hostel", () => ({ HostelModel: { findById: () => lean(() => ({ slug: "sunrise" })) } }));
vi.mock("@hostel/db/models/HostelMember", () => ({ HostelMemberModel: {} }));
vi.mock("@hostel/db/models/CookAccount", () => ({ CookAccountModel: {} }));
vi.mock("@/modules/platform-config/site-config.service", () => ({
  getSiteConfigSection: async () => ({
    free: { maxResidents: 10, name: "Free", portalAccess: { cooks: 1, wardens: 1 } },
    plans: [{ id: "pro", maxResidents: 100, name: "Pro", portalAccess: { cooks: 3, wardens: 2 } }],
  }),
}));
vi.mock("@/modules/residents/resident-notify", () => ({
  resolveHostelAdminContacts: async () => [{ email: "a@b.c", userId: "u1" }],
}));
vi.mock("@/modules/notifications/notification.service", () => ({ createInAppNotification: mocks.notify }));

import { assertPlanRoom, planState, seatsOver, serviceUnlocked } from "@/modules/billing/plan-limits";

const hostelId = new Types.ObjectId();

describe("assertPlanRoom", () => {
  beforeEach(() => {
    mocks.notify.mockReset().mockResolvedValue(undefined);
    mocks.planId = "pro";
    mocks.trialEndsAt = null;
  });

  it("lets the 100th resident in and stops the 101st, telling the admins", async () => {
    mocks.residents = 99;
    await expect(assertPlanRoom(hostelId, "residents")).resolves.toBeUndefined();

    mocks.residents = 100;
    await expect(assertPlanRoom(hostelId, "residents")).rejects.toMatchObject({
      errorCode: "PLAN_LIMIT_REACHED",
      message: expect.stringContaining("Please upgrade your plan"),
      status: 409,
    });
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ category: "PAYMENT", data: expect.objectContaining({ type: "PLAN_DUE" }) }),
    );
  });

  it("counts a whole list being added at once", async () => {
    mocks.residents = 90;
    await expect(assertPlanRoom(hostelId, "residents", 11)).rejects.toMatchObject({ status: 409 });
  });

  it("never blocks a hostel with no plan chosen", async () => {
    mocks.planId = null;
    mocks.residents = 10_000;
    await expect(assertPlanRoom(hostelId, "residents")).resolves.toBeUndefined();
  });

  it("holds an unpaid, finished trial to the free tier's caps", async () => {
    mocks.planId = null;
    mocks.trialEndsAt = new Date(Date.now() - 86_400_000);
    mocks.residents = 9;
    await expect(assertPlanRoom(hostelId, "residents")).resolves.toBeUndefined();

    mocks.residents = 10;
    await expect(assertPlanRoom(hostelId, "residents")).rejects.toMatchObject({
      message: expect.stringContaining("Free plan allows 10 residents"),
      status: 409,
    });
  });

  it("leaves a trial that is still running uncapped", async () => {
    mocks.planId = null;
    mocks.trialEndsAt = new Date(Date.now() + 86_400_000);
    mocks.residents = 10_000;
    await expect(assertPlanRoom(hostelId, "residents")).resolves.toBeUndefined();
  });
});

describe("planState", () => {
  const catalog = {
    free: { maxResidents: 10, name: "Free", portalAccess: { cooks: 1, wardens: 1 } },
    plans: [{ id: "pro", maxResidents: 100, name: "Pro", portalAccess: { cooks: 3, wardens: 2 } }],
  } as unknown as Parameters<typeof planState>[0];
  const now = new Date("2026-11-09T00:00:00Z");
  const past = new Date("2026-11-01T00:00:00Z");
  const future = new Date("2026-12-01T00:00:00Z");

  it("puts a live paid plan, a lifetime plan and a running trial where they belong", () => {
    expect(planState(catalog, { currentPeriodEnd: future, planId: "pro" }, now).kind).toBe("paid");
    expect(planState(catalog, { lifetimeSince: past, planId: "pro" }, now).kind).toBe("paid");
    expect(planState(catalog, { planId: "pro", trialEndsAt: future }, now).kind).toBe("trial");
  });

  it("drops a lapsed plan, an unpaid choice and an ended trial to Free", () => {
    expect(planState(catalog, { currentPeriodEnd: past, planId: "pro" }, now).kind).toBe("free");
    expect(planState(catalog, { planId: "pro", trialEndsAt: past }, now).kind).toBe("free");
    expect(planState(catalog, { trialEndsAt: past }, now).plan?.name).toBe("Free");
  });

  it("leaves a hostel from before trials uncapped", () => {
    expect(planState(catalog, {}, now)).toEqual({ kind: "none", plan: null });
  });

  it("names the seats past their cap", () => {
    const free = planState(catalog, { trialEndsAt: past }, now).plan!;
    expect(seatsOver(free, { cooks: 1, residents: 34, wardens: 2 })).toEqual(["residents", "wardens"]);
  });
});


describe("serviceUnlocked", () => {
  const catalog = {
    free: { maxResidents: 10, name: "Free", portalAccess: { cooks: 1, wardens: 1 } },
    plans: [{ id: "go" }, { id: "pro" }, { id: "max" }],
    services: [{ plan: "max", slug: "public-page-branding" }],
  } as never;
  const day = 86_400_000;
  const now = new Date("2026-12-06T00:00:00Z");
  const live = new Date(now.getTime() + day);
  const gone = new Date(now.getTime() - day);

  it("opens on a live Max plan and a running trial, and nowhere else", () => {
    const slug = "public-page-branding";
    expect(serviceUnlocked(catalog, { currentPeriodEnd: live, planId: "max" }, slug, now)).toBe(true);
    expect(serviceUnlocked(catalog, { lifetimeSince: gone, planId: "max" }, slug, now)).toBe(true);
    expect(serviceUnlocked(catalog, { trialEndsAt: live }, slug, now)).toBe(true);
    expect(serviceUnlocked(catalog, { currentPeriodEnd: live, planId: "pro" }, slug, now)).toBe(false);
    expect(serviceUnlocked(catalog, { currentPeriodEnd: gone, planId: "max" }, slug, now)).toBe(false);
    expect(serviceUnlocked(catalog, { trialEndsAt: gone }, slug, now)).toBe(false);
    expect(serviceUnlocked(catalog, null, slug, now)).toBe(false);
    expect(serviceUnlocked(catalog, { currentPeriodEnd: live, planId: "max" }, "no-such-service", now)).toBe(false);
  });
});
