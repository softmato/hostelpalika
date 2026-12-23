import { describe, expect, it } from "vitest";

import { addressFromPin, savedAddress } from "@hostel/constants/kyc-address";

const birgunj = { address: "Main Rd", area: "Sirsiya", city: "Birgunj", province: "Madhesh" };

describe("the address a pin fills in", () => {
  it("treats the old default city as empty, so the pin's city wins", () => {
    expect(addressFromPin(savedAddress({ area: "", city: "Kathmandu" }), birgunj)).toEqual(birgunj);
  });

  it("replaces another city's words, and keeps the owner's own in the same city", () => {
    expect(addressFromPin(savedAddress({ address: "Old", area: "Sirsiya", city: "Kathmandu" }), birgunj)).toEqual(birgunj);
    expect(addressFromPin(savedAddress({ address: "Near the school", area: "Adarsha Nagar", city: "birgunj" }), birgunj)).toMatchObject({
      address: "Near the school",
      area: "Adarsha Nagar",
    });
  });

  it("changes nothing when the map knows no address there", () => {
    const own = savedAddress({ area: "Baneshwor", city: "Kathmandu" });
    expect(addressFromPin(own, undefined)).toEqual(own);
  });
});
