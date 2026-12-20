import { looksShared } from "@hostel/shared/constants/room-types";
import { describe, expect, it } from "vitest";

import { nameClash } from "@/modules/hostels/hostel-profile.service";

describe("room type and shared space names", () => {
  it("treats one name in two spellings as taken", () => {
    expect(nameClash(["Single Room", "Gym", "gym "])).toBe("gym ");
    expect(nameClash(["Single Room", "Gym"])).toBeNull();
  });

  it("starts a gym or hall with no beds, and a bedroom with beds", () => {
    expect(["Jym", "Gym", "Study Hall", "Kitchen"].every(looksShared)).toBe(true);
    expect(["Wow Suites - 1 AC Apartment", "Single Deluxe", "Attached Luxury (2 Bed)"].some(looksShared)).toBe(false);
  });
});
