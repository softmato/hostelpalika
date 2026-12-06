import { nameMatch, profileScore } from "@hostel/shared/constants/profile-score";
import { describe, expect, it } from "vitest";

// The same fixtures as server/internal/modules/hostels/score_test.go.
describe("profileScore", () => {
  it("is 0 with every check missing on an empty hostel", () => {
    const { missing, score } = profileScore({});
    expect(score).toBe(0);
    expect(missing.map((row) => row.key)).toEqual([
      "photos", "roomPhoto", "description", "rooms", "facilities", "food", "gate", "rules", "phone", "address",
    ]);
  });

  it("rounds a partial profile", () => {
    const { missing, score } = profileScore({
      contact: { phone: "9800000000" },
      facilities: ["WiFi", "Hot water", "Laundry", "CCTV", "Parking"],
      location: { landmark: "Near the stadium" },
      photos: [{ kind: "ROOM" }],
    });
    expect(score).toBe(40);
    expect(missing.map((row) => row.key)).toEqual(["photos", "description", "rooms", "food", "gate", "rules"]);
  });
});

describe("nameMatch", () => {
  it("ranks the whole name over a part of it", () => {
    expect(nameMatch("Everest Boys Hostel", " everest boys hostel ")).toBe(2);
    expect(nameMatch("Everest Boys Hostel", "everest")).toBe(1);
    expect(nameMatch("Everest Boys Hostel", "annapurna")).toBe(0);
    expect(nameMatch("Everest Boys Hostel", undefined)).toBe(0);
  });
});
