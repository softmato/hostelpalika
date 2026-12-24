import { describe, expect, it } from "vitest";

import { billTitle, deskMethods, firstTicked, unpaidFine, trailBills, unpaidBills } from "./desk-collect";

const profile = {
  bankAccountNumber: null,
  esewaId: "9800000000",
  extraAccounts: [{ accountName: null, bankName: "NIC", kind: "BANK", number: "123" }],
  khaltiId: null,
  staticQrAssetId: null,
} as never;

describe("desk collect", () => {
  it("shows Cash plus only the methods the hostel saved", () => {
    expect(deskMethods(null)).toEqual(["CASH"]);
    expect(deskMethods(profile)).toEqual(["CASH", "ESEWA", "BANK"]);
    expect(deskMethods({ ...(profile as object), enabledProviders: ["FONEPAY"] } as never)).toEqual(["CASH"]);
  });

  it("lists unpaid billed months oldest first", () => {
    const month = (period: string, due: number, paid: number, invoiceId: string | null = "i") =>
      ({ dueAmount: due, invoiceId, paidAmount: paid, period }) as never;
    const ledger = { months: [month("2083-05", 100, 0), month("2083-03", 100, 100), month("2083-04", 100, 40), month("2083-06", 0, 0, null)] } as never;

    expect(unpaidBills(ledger).map((m) => m.period)).toEqual(["2083-04", "2083-05"]);
  });

  it("collects a new resident's joining charges with their first rent, not the rent alone", () => {
    const bill = (invoiceId: string, period: string | null, dueAmount: number, dueDate: string, paidAmount = 0) =>
      ({ dueAmount, dueDate, invoiceId, paidAmount, period }) as never;
    const ledger = {
      months: [bill("rent9", "2083-09", 4000, "2026-12-16"), bill("rent8", "2083-08", 2000, "2026-11-17")],
      oneOffs: [bill("join", null, 10_000, "2026-11-17")],
    } as never;
    const unpaid = unpaidBills(ledger);

    expect(unpaid.map((item) => item.invoiceId)).toEqual(["join", "rent8", "rent9"]);
    // The current month's row holds all three; an older month's row stops at itself.
    expect(firstTicked(unpaid, "2083-09", ["join"])).toEqual(["join", "rent8", "rent9"]);
    expect(firstTicked(unpaid, "2083-08", [])).toEqual(["rent8"]);
    expect(trailBills(ledger)[0]?.invoiceId).toBe("rent9");
  });

  it("names a bill by its month, else by what it is for", () => {
    const line = (description: string, amount = 1) => ({ amount, description });

    expect(billTitle({ lines: [line("Monthly rent")], period: "2083-08" }, (key) => `m${key}`)).toBe("m2083-08");
    expect(billTitle({ lines: [line("Admission fee"), line("Security deposit")] }, String)).toBe("Joining charges");
    expect(billTitle({ lines: [line("Security deposit"), line("Discount", -1)] }, String)).toBe("Security deposit");
    expect(billTitle({ lines: [] }, String)).toBe("Other charges");
  });
});

describe("unpaidFine", () => {
  const lines = [
    { amount: 9000, basis: "SCHEDULE" },
    { amount: 2400, basis: "FINE" },
  ];

  it("is what is left of the fine once payments have cleared the rent first", () => {
    expect(unpaidFine({ dueAmount: 11400, lines, paidAmount: 0 })).toBe(2400);
    expect(unpaidFine({ dueAmount: 11400, lines, paidAmount: 10000 })).toBe(1400);
    expect(unpaidFine({ dueAmount: 11400, lines, paidAmount: 11400 })).toBe(0);
    expect(unpaidFine({ dueAmount: 9000, lines: null, paidAmount: 0 })).toBe(0);
  });
});
