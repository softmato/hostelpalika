import { bedsLabel, bedsOfType } from "@hostel/shared/constants/room-types";
import { describe, expect, it } from "vitest";

import { roomBeds } from "@/modules/hostels/hostel-rooms.service";

describe("a room type's own beds", () => {
  it("wins over the guess from the name", () => {
    const suite = { bedName: "King Size Bed", bedsPerRoom: 2, roomType: "Wow Suites - 1 AC Apartment" };

    expect(bedsOfType(suite)).toBe(2);
    expect(bedsLabel(suite)).toBe("2 King Size Beds");
    expect(bedsLabel({ ...suite, bedsPerRoom: 1 })).toBe("1 King Size Bed");
    expect(bedsLabel({ bedName: "1 King Size Bed", bedsPerRoom: 1, roomType: "1 BHK", unit: true })).toBe("1 King Size Bed");
    expect(bedsLabel({ roomType: "Triple Sharing" })).toBe("3 beds");
  });

  it("gives new rooms the owner's count when an old app sends the guess", () => {
    const own = { beds: 4, unit: false };

    expect(roomBeds("Double Sharing", own, 2)).toBe(4);
    expect(roomBeds("Double Sharing", own)).toBe(4);
    expect(roomBeds("Double Sharing", own, 3)).toBe(3);
    expect(roomBeds("2 BHK", { beds: 1, unit: true }, 3)).toBe(1);
  });
});
