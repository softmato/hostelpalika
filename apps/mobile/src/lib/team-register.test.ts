import { describe, expect, it } from "vitest";

import { blankForm, firstProblem, type RegisterForm, registerPayload } from "@/lib/team-register";

const money = { amount: 500, maxFee: 1000 };
const room = { bedsPerRoom: 2, monthlyRent: 9000, rooms: 3, roomType: "Double Sharing", vacantBeds: 1 };
const form: RegisterForm = { ...blankForm, area: "Baneshwor", hostelName: "Sunrise", ownerName: "Ram", phone: "9800000000", planId: "go", rooms: [room] };

describe("firstProblem", () => {
  it("lets a complete form through every step", () => {
    for (const step of [0, 1, 2, 3, 4]) expect(firstProblem(step, form, money)).toBeNull();
  });

  it("stops a rent-less room, too many free beds and a fee over the limit", () => {
    expect(firstProblem(2, { ...form, rooms: [{ ...room, monthlyRent: 0 }] }, money)).toMatch(/rent/);
    expect(firstProblem(2, { ...form, rooms: [{ ...room, vacantBeds: 7 }] }, money)).toMatch(/Free beds/);
    expect(firstProblem(2, { ...form, referralDiscount: 100 }, money)).toMatch(/discount/);
    expect(firstProblem(4, form, { amount: 1001, maxFee: 1000 })).toMatch(/setup fee/);
  });
});

describe("registerPayload", () => {
  it("adds up the beds and never sends a room photo of a type that is gone", () => {
    const payload = registerPayload({ ...form, photos: [{ kind: "ROOM", roomType: "Single", url: "https://x/y.jpg" }] }, 500);

    expect(payload.capacitySummary).toEqual({ totalBeds: 6, totalRooms: 3, vacantBeds: 1 });
    expect(payload.photos).toEqual([{ kind: "INTERIOR", url: "https://x/y.jpg" }]);
    expect(payload.payment).toMatchObject({ amount: 500, method: "CASH" });
  });
});
