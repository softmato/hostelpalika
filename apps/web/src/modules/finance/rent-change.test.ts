import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The owner's table (2026-12-16): a price cut reaches every bill, and a price
 * rise leaves a bill with money on it alone unless the hostel asks.
 */
const mocks = vi.hoisted(() => ({
  invoices: vi.fn(),
  pending: vi.fn(async () => null),
  release: vi.fn(),
  setCredit: vi.fn(),
  settled: 0,
  total: 0,
}));

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@/modules/finance/audit-finance", () => ({ auditFinanceAction: vi.fn() }));
vi.mock("@/modules/finance/billing.service", () => ({
  billedMoveOut: () => null,
  findBillableResidents: async () => [{ _id: residentId, firstName: "Asha", lastName: "Rai" }],
}));
vi.mock("@/modules/finance/credit-balance.service", () => ({
  releaseAppliedCredit: mocks.release,
  setConcessionCredit: mocks.setCredit,
}));
// A card is just its one rent here; proration has its own tests.
vi.mock("@/modules/finance/fee-schedule.service", () => ({
  billStart: () => null,
  computeInvoiceAmount: (amount: number) => ({ amount }),
  discountRent: (amount: number, percent: number) => amount - Math.floor((amount * percent) / 100),
  residentPeriodBounds: () => ({}),
  resolveMonthlyCharge: (_resident: unknown, card: { rent: number }) => ({ amount: card.rent, basis: "SCHEDULE" }),
}));
vi.mock("@/modules/finance/payment-event.service", () => ({
  recomputeInvoiceBalance: async () => ({ settledAmount: mocks.settled }),
}));
vi.mock("@hostel/db/models/FeeSchedule", () => ({ FeeScheduleModel: { find: () => ({ lean: async () => [] }) } }));
vi.mock("@hostel/db/models/Invoice", () => ({ InvoiceModel: { find: mocks.invoices } }));
vi.mock("@hostel/db/models/InvoiceBalance", () => ({
  InvoiceBalanceModel: { findOne: () => ({ select: () => ({ lean: async () => ({ settledAmount: mocks.settled }) }) }) },
}));
vi.mock("@hostel/db/models/PaymentEvent", () => ({ PaymentEventModel: { exists: mocks.pending } }));

import { applyRentChange } from "@/modules/finance/rent-change";

const residentId = new Types.ObjectId();

async function change(rent: number, settled: number, includePaid = false, credit = 0) {
  const lines = [
    { amount: 10000, basis: "SCHEDULE", description: "Monthly rent" },
    ...(credit ? [{ amount: -credit, basis: "CREDIT", description: "Credit from earlier overpayment" }] : []),
  ];
  const invoice = {
    _id: new Types.ObjectId(),
    hostelId: new Types.ObjectId(),
    lines,
    period: "2083-09",
    residentId,
    save: vi.fn(),
    totalAmount: 10000 - credit,
  };

  mocks.invoices.mockResolvedValue([invoice]);
  mocks.settled = settled;

  const [row] = await applyRentChange({
    hostelId: invoice.hostelId,
    includePaid,
    next: { rent } as never,
    previous: { rent: 10000 } as never,
    principal: {} as never,
  });

  return { invoice, row: row! };
}

describe("applyRentChange", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    // rent, paid, includePaid, bill, due, credit, kept
    [9000, 0, false, 9000, 9000, 0, false],
    [11000, 0, false, 11000, 11000, 0, false],
    [9000, 6000, false, 9000, 3000, 0, false],
    [11000, 6000, false, 10000, 4000, 0, true],
    [9000, 10000, false, 9000, 0, 1000, false],
    [11000, 10000, false, 10000, 0, 0, true],
    [11000, 10000, true, 11000, 1000, 0, false],
  ])("rent %i, paid %i, include paid %s", async (rent, paid, includePaid, bill, due, credit, kept) => {
    const { invoice, row } = await change(rent, paid, includePaid);

    expect(row).toMatchObject({ after: bill, credit, due, kept, name: "Asha Rai" });
    expect(invoice.totalAmount).toBe(bill);
    expect(invoice.lines.reduce((total, line) => total + line.amount, 0)).toBe(bill);
  });

  it("gives back credit a cheaper bill no longer needs", async () => {
    const { invoice, row } = await change(9000, 0, false, 10000);

    expect(invoice.totalAmount).toBe(0);
    expect(row.credit).toBe(1000);
    expect(mocks.release).toHaveBeenCalledWith(expect.objectContaining({ amount: 1000 }));
  });
});
