import { describe, expect, it } from "vitest";

import kept from "@hostel/shared/constants/native-agreement.en.json";
import { nativeAgreementInNepali } from "@hostel/shared/constants/native-agreement-ne";

/** The English is what gets signed; Go's own test keeps the file equal to it. Every part, none, and each way to pay the setup say every line there is. */
describe("the Native Branding agreement in Nepali", () => {
  it.each(Object.entries(kept))("covers every section: %s", (_, terms) => {
    const own = terms.map((section) => ({ ...section, points: section.points.map((point) => point.replace("Rs 10,000", "Rs 9,000")) }));
    const nepali = nativeAgreementInNepali(own);

    nepali.forEach((section, at) => {
      expect(section.heading).not.toBe(terms[at]!.heading);
      expect(section.points).toHaveLength(terms[at]!.points.length);
    });
    expect(nepali[1]!.points[1]).toContain("एक महिनाको Rs 9,000, छ महिनाको Rs 55,000, वा एक वर्षको Rs 1,00,000");
    expect(nepali.flatMap((section) => section.points).join()).not.toMatch(/\{\d\}/);
  });

  it("shows a changed section in English", () => {
    const changed = kept.everything.map((section, at) => (at === 3 ? { ...section, points: ["Something new.", ...section.points.slice(1)] } : section));

    expect(nativeAgreementInNepali(changed)[3]).toEqual(changed[3]);
  });
});
