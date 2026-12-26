import { describe, expect, it } from "vitest";

import { nativeBrandingFaq, nativeBrandingJsonLd, nativeFromPrice, nativeList } from "@/lib/native-branding-seo";

describe("Native Branding in search", () => {
  it("quotes the live list everywhere, not the shipped one", () => {
    const list = nativeList({ monthly: 11000, setup: 36000 });
    const cost = nativeBrandingFaq(list)[1].answer;

    // The portal is what is left once the three parts are taken out.
    expect(nativeFromPrice(list)).toBe("From NPR 5,000 a month, and NPR 11,000 once");
    expect(cost).toContain("NPR 5,000 a month");
    expect(cost).toContain("NPR 11,000 a month and NPR 36,000 once");
    expect(nativeBrandingJsonLd(list).offers.map((offer) => offer.priceSpecification[0].price)).toEqual([5000, 11000]);
  });
});
