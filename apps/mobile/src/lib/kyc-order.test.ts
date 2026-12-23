import { describe, expect, it } from "vitest";

import { KYC_REQUIRED, kycChapters, kycNeed, kycOrder, kycProgress, nextOpenStep } from "./kyc-order";
import { stepsLeft } from "@hostel/constants/kyc-ne";

// An older server's order: the app's own order must win over it.
const server = ["details", "photos", "rates", "rooms", "documents", "payout", "payments", "opening", "food", "rules", "facilities", "location", "agreement"];
const kyc = (status: string | null, done: string[] = [], extra: string[] = []) => ({
  review: status ? { status } : null,
  steps: [...server, ...extra].map((key) => ({ done: done.includes(key), key, required: Boolean(status) && KYC_REQUIRED.includes(key) })),
});

describe("kyc order", () => {
  it("shows only the six required steps until approval, one tap first and the signature last", () => {
    for (const status of ["DRAFT", "SUBMITTED", "REJECTED"]) {
      expect(kycOrder(kyc(status)).map((step) => step.key)).toEqual(KYC_REQUIRED);
    }
    expect(kycProgress(kyc("DRAFT", ["details", "food", "rules"]))).toEqual({ done: 1, left: 5, next: "location", percent: 17, total: 6 });
    expect(stepsLeft(1)).toBe("1 step left");
  });

  it("opens the rest after approval, and for a hostel with no review, with nothing lost", () => {
    for (const status of ["APPROVED", null]) {
      const order = kycOrder(kyc(status, [], ["newthing"])).map((step) => step.key);
      expect(order).toHaveLength(14);
      expect(order.at(-1)).toBe("newthing");
      expect(order.indexOf("rates")).toBeLessThan(order.indexOf("rooms"));
    }
    expect(kycChapters(kyc(null).steps).map((chapter) => chapter.title)).toEqual(["Your hostel", "Rooms & price", "Daily life", "Money", "Verify"]);
  });

  it("says in a few words what an unfinished step wants", () => {
    const of = (types: string[], photoCount = 0) => ({ documents: types.map((type) => ({ status: "PENDING", type })), minPhotos: 3, photoCount });
    expect(kycNeed(of([]), "photos")).toBe("Add 3 photos");
    expect(kycNeed(of([], 2), "photos")).toBe("Add 1 more");
    expect(kycNeed(of([]), "documents")).toBe("Add your ID and PAN / VAT");
    expect(kycNeed(of(["Owner ID proof"]), "documents")).toBe("Add your PAN / VAT");
    expect(kycNeed(of(["PAN / VAT document"]), "documents")).toBe("Add your ID");
  });

  it("goes to the next open step, or back to the list", () => {
    expect(nextOpenStep(kyc("DRAFT", ["location"]), "details")).toBe("rates");
    expect(nextOpenStep(kyc("DRAFT"), "agreement")).toBeNull();
    expect(kycProgress(kyc("DRAFT", server)).next).toBeNull();
  });
});
