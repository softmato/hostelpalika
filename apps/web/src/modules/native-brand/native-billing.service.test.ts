import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FakeModel } from "../../../test/fake-mongo";

/** Go proves the same rules on a real database: `nativebranding/billing_db_test.go`. */
const sent = vi.hoisted(() => ({
  bells: [] as Array<{ body: string; title: string; userId: string }>,
  commission: 0,
  mails: [] as Array<{ subject: string; to: string }>,
}));

function fake(exportName: string) {
  return async () => {
    const { fakeModel } = await import("../../../test/fake-mongo");

    return { [exportName]: fakeModel() };
  };
}

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@hostel/db/models/AuditLog", fake("AuditLogModel"));
vi.mock("@hostel/db/models/Hostel", fake("HostelModel"));
vi.mock("@hostel/db/models/HostelSubscription", fake("HostelSubscriptionModel"));
vi.mock("@hostel/db/models/HostelSettings", fake("HostelSettingsModel"));
vi.mock("@hostel/db/models/NativeBrand", fake("NativeBrandModel"));
vi.mock("@hostel/db/models/ReceiptCounter", fake("ReceiptCounterModel"));
vi.mock("@hostel/db/models/SubscriptionInvoice", fake("SubscriptionInvoiceModel"));
vi.mock("@hostel/db/models/SubscriptionPayment", fake("SubscriptionPaymentModel"));
vi.mock("@hostel/db/models/User", fake("UserModel"));
vi.mock("@/modules/platform-config/site-config.service", () => ({ getSiteConfigSection: vi.fn(async () => ({})) }));
vi.mock("@/modules/platform-config/operations-config", () => ({ getOperationsConfig: vi.fn(async () => ({})) }));
vi.mock("@/modules/residents/resident-notify", () => ({}));
vi.mock("@/modules/team/team-commission.service", () => ({
  creditTeamCommission: vi.fn(async () => {
    sent.commission += 1;
  }),
}));
vi.mock("@/modules/billing/billing-gateway", () => ({ documentDownloadUrl: () => "https://x.test/doc" }));
vi.mock("@/modules/billing/documents/issue", () => ({ ensureLocalReceiptNumber: vi.fn() }));
vi.mock("@/modules/billing/softmato/config", () => ({ isSoftmatoConfigured: () => false, softmatoConfig: () => null }));
vi.mock("@/modules/hostels/hostel-registration.events", () => ({
  attach: async () => [],
  formatEmailDate: (value: Date) => value.toISOString().slice(0, 10),
  hostelBillingUrl: (slug: string) => `https://x.test/${slug}/admin/billing`,
  onPaymentSettled: vi.fn(),
}));
vi.mock("@/modules/notifications/notification.service", () => ({
  createInAppNotification: vi.fn(async (input: { body: string; title: string; userId: string }) => {
    sent.bells.push(input);
  }),
}));
vi.mock("@hostel/shared/email/sender", () => ({
  sendEmail: vi.fn(async (input: { subject: string; to: string }) => {
    sent.mails.push(input);

    return { sent: true };
  }),
}));
vi.mock("@/modules/billing/billing-hostel", () => ({ billingHostelId: async (id: unknown) => new Types.ObjectId(String(id)) }));
vi.mock("@/modules/billing/subscription.service", async () => {
  const { SubscriptionPaymentModel } = await import("@hostel/db/models/SubscriptionPayment");
  const { HostelSubscriptionModel } = await import("@hostel/db/models/HostelSubscription");
  let number = 0;

  class SubscriptionError extends Error {
    constructor(
      message: string,
      public errorCode: string,
      public status: number,
    ) {
      super(message);
    }
  }

  return {
    SubscriptionError,
    allocateNumber: async () => `SUB-${(number += 1)}`,
    ensureInvoiceRaised: async (invoice: unknown) => invoice,
    getOrCreateSubscription: async () => HostelSubscriptionModel.findOne({}).lean(),
    getSubscriptionState: async () => null,
    outstandingFor: async (invoice: { _id: Types.ObjectId; amount: number }) => {
      const paid = (
        await SubscriptionPaymentModel.find({ invoiceId: invoice._id, status: "SETTLED" }).lean<{ amount: number }[]>()
      ).reduce((sum, row) => sum + row.amount, 0);

      return { outstanding: Math.max(0, invoice.amount - paid), paid };
    },
    resolveBillingContact: async () => ({ email: "owner@wow.test", name: "Wow Owner" }),
  };
});

const { settlePayment } = await import("@/modules/billing/subscription-payment.service");
const { raiseNativeBill, runNativeRenewals } = await import("./native-billing.service");
const { endNativeBranding, forgetNativeBrands } = await import("./native-brand.service");
const model = async (path: Promise<Record<string, unknown>>) => Object.values(await path)[0] as FakeModel;
const brands = await model(import("@hostel/db/models/NativeBrand"));
const bills = await model(import("@hostel/db/models/SubscriptionInvoice"));
const hostels = await model(import("@hostel/db/models/Hostel"));
const payments = await model(import("@hostel/db/models/SubscriptionPayment"));
const subscriptions = await model(import("@hostel/db/models/HostelSubscription"));

const main = new Types.ObjectId();
const owner = new Types.ObjectId();
const DAY = 86_400_000;
// The end of a Nepal day, as every period end is.
const END = new Date("2026-11-16T18:14:59.999Z");
const on = (days: number) => new Date(END.getTime() + days * DAY - 6 * 3_600_000);
const brand = () => brands.docs[0] as { offAt?: Date | null; period: { cycle: string; end: Date; start: Date } };
const open = () => bills.docs.filter((row) => row.status === "OPEN");

function seed(over: Record<string, unknown> = {}) {
  brands.reset([
    {
      hostelId: main,
      offAt: null,
      period: { cycle: "monthly", end: END, start: new Date("2026-10-17T18:15:00.000Z") },
      price: { annual: 90000, halfYearly: 50000, monthly: 9000, setup: 0 },
      slug: "wow",
      stage: "LIVE",
      ...over,
    },
  ]);
  forgetNativeBrands();
}

async function pay(claimedAt: Date | null, at: Date) {
  const bill = open()[0] as { _id: Types.ObjectId; amount: number; hostelId: Types.ObjectId; subscriptionId: Types.ObjectId };
  const payment = await payments.create({
    amount: bill.amount,
    claimedAt,
    hostelId: main,
    invoiceId: bill._id,
    method: claimedAt ? "MANUAL" : "SOFTMATO",
    status: claimedAt ? "IN_REVIEW" : "PENDING",
    subscriptionId: bill.subscriptionId,
  });

  vi.setSystemTime(at);
  await settlePayment(String(payment._id));

  const { end } = brand().period;

  // Delivered twice: nothing moves again.
  await settlePayment(String(payment._id));
  expect(brand().period.end).toEqual(end);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  sent.bells.length = 0;
  sent.mails.length = 0;
  sent.commission = 0;
  bills.reset();
  payments.reset();
  hostels.reset([{ _id: main, name: "Wow Residency", ownerId: owner, slug: "wow-residency" }]);
  subscriptions.reset([{ currentPeriodEnd: on(150), hostelId: main, planId: "go", source: "TEAM", status: "ACTIVE" }]);
  seed();
});

describe("the bill", () => {
  it("is raised once at the client's own price, and another length replaces it", async () => {
    const first = await raiseNativeBill(main, "monthly", null, on(-6));

    expect(first).toMatchObject({ amount: 9000, dueAt: END, kind: "NATIVE", planId: "native-branding" });
    expect((await raiseNativeBill(main, "monthly", null, on(-6))).invoiceNumber).toBe(first.invoiceNumber);

    const year = await raiseNativeBill(main, "annual", null, on(-6));

    expect(year.amount).toBe(90000);
    expect(open().map((row) => row.invoiceNumber)).toEqual([year.invoiceNumber]);
  });

  it("asks the price agreed now, not the one it was made at", async () => {
    const old = await raiseNativeBill(main, "monthly", null, on(-6));

    seed({ price: { annual: 90000, halfYearly: 50000, monthly: 8000, setup: 0 } });
    expect(await raiseNativeBill(main, "monthly", null, on(-6))).toMatchObject({ amount: 8000 });
    expect(open()).toHaveLength(1);
    expect(open()[0]?.invoiceNumber).not.toBe(old.invoiceNumber);
  });

  it("changes with the price once a payment that was on its way comes to nothing", async () => {
    const old = await raiseNativeBill(main, "monthly", null, on(-20));
    const proof = await payments.create({ invoiceId: old._id, status: "IN_REVIEW" });

    seed({ price: { annual: 90000, halfYearly: 50000, monthly: 8000, setup: 0 } });
    await runNativeRenewals(on(-19));
    expect(open()).toMatchObject([{ amount: 9000, invoiceNumber: old.invoiceNumber }]);

    await payments.updateOne({ _id: proof._id }, { $set: { status: "FAILED" } });
    await runNativeRenewals(on(-18));
    expect(open()).toMatchObject([{ amount: 8000 }]);
    expect(sent.bells).toHaveLength(0);
  });

  it("is refused while we have it switched off, and dropped when the hostel leaves", async () => {
    await raiseNativeBill(main, "monthly", null, on(-6));
    await endNativeBranding(main, on(-5));
    expect(open()).toHaveLength(0);
    expect(brand().offAt).toEqual(on(-5));
    await expect(raiseNativeBill(main, "monthly", null, on(-4))).rejects.toMatchObject({ errorCode: "NATIVE_BRANDING_OFF" });
  });
});

describe("the days a payment buys", () => {
  const oneMonth = new Date("2026-12-15T18:14:59.999Z");

  it.each([
    ["early", null, on(-6)],
    ["in grace", null, on(2)],
    ["proof sent in grace, checked after it", on(2), on(9)],
  ])("%s: follows the old end", async (_name, claimedAt, at) => {
    await raiseNativeBill(main, "monthly", null, on(-6));
    await pay(claimedAt, at);
    expect(brand().period).toEqual({ cycle: "monthly", end: oneMonth, start: new Date(END.getTime() + 1) });
  });

  it.each([
    ["Off", 9],
    ["Ended", 40],
  ])("after %s: starts on the day it is paid, and the bill says so", async (_name, day) => {
    await raiseNativeBill(main, "monthly", null, on(-6));
    await pay(null, on(day));
    expect(brand().period.start.getTime()).toBeGreaterThan(on(day - 1).getTime());
    expect(bills.docs[0]).toMatchObject({ periodEnd: brand().period.end, periodStart: brand().period.start, status: "PAID" });
  });

  it("before go-live: waits, and never touches the plan or earns commission", async () => {
    const plan = { ...subscriptions.docs[0] };

    seed({ period: { cycle: null, end: null, start: null }, stage: "APP" });
    await raiseNativeBill(main, "monthly", null, on(-6));
    await pay(null, on(-5));
    expect(brand().period.end).toBeNull();
    expect(bills.docs[0]).toMatchObject({ periodStart: null, status: "PAID" });
    await expect(raiseNativeBill(main, "monthly", null, on(-4))).rejects.toMatchObject({ errorCode: "NATIVE_FIRST_PERIOD_PAID" });
    expect(subscriptions.docs[0]).toEqual(plan);
    expect(sent.commission).toBe(0);
  });

  it("before go-live: a price that went up asks for the rest, for the same length", async () => {
    const waiting = { period: { cycle: null, end: null, start: null }, stage: "APP" };

    seed(waiting);
    await raiseNativeBill(main, "annual", null, on(-6));
    await pay(null, on(-5));
    seed({ ...waiting, price: { annual: 120000, halfYearly: 60000, monthly: 12000, setup: 0 } });
    await expect(raiseNativeBill(main, "monthly", null, on(-4))).rejects.toMatchObject({ errorCode: "NATIVE_FIRST_PERIOD_PAID" });
    expect(await raiseNativeBill(main, "annual", null, on(-4))).toMatchObject({ amount: 30000, periodStart: null });

    // Cheaper again before the rest is paid: nothing is left to pay.
    seed({ ...waiting, price: { annual: 80000, halfYearly: 60000, monthly: 12000, setup: 0 } });
    await expect(raiseNativeBill(main, "annual", null, on(-4))).rejects.toMatchObject({ errorCode: "NATIVE_FIRST_PERIOD_PAID" });
    expect(open()).toHaveLength(0);
  });
});

describe("the notices", () => {
  it("go once each, to the owner only, on the days of §4", async () => {
    const told: number[] = [];

    for (let day = -10; day <= 5; day += 1) {
      const before = sent.bells.length;

      vi.setSystemTime(on(day));
      await runNativeRenewals(on(day));
      await runNativeRenewals(on(day));
      if (sent.bells.length > before) told.push(day);
      expect(sent.bells.length - before).toBeLessThanOrEqual(1);
    }

    expect(told).toEqual([-7, -3, -1, 1, 2, 3]);
    expect(sent.mails).toHaveLength(6);
    expect(new Set(sent.bells.map((bell) => bell.userId))).toEqual(new Set([String(owner)]));
    expect(sent.bells[0]?.title).toBe("Native Branding ends in 7 days");
    expect(sent.bells.at(-1)?.title).toBe("Native Branding has ended");
    expect(open()).toHaveLength(1);
  });

  it("stay quiet while we check a proof, and while it is switched off", async () => {
    const bill = await raiseNativeBill(main, "monthly", null, on(-6));

    await payments.create({ invoiceId: bill._id, status: "IN_REVIEW" });
    await runNativeRenewals(on(-3));
    seed({ offAt: on(-4) });
    await runNativeRenewals(on(-1));
    expect(sent.bells).toHaveLength(0);
  });
});
