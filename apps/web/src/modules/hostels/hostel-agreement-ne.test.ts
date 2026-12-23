import { describe, expect, it } from "vitest";

import { agreementTerms } from "@/modules/hostels/hostel-agreement-terms";
import { agreementInNepali, sectionMark } from "@hostel/shared/constants/kyc-ne";

const parties = (contact: { email: string; supportPhone: string }) => ({
  company: { address: "", legalName: "Softmato", pan: "", phone: "", ...contact },
  hostel: { address: "", name: "Test" },
  owner: { email: "", name: "", phone: "" },
});

describe("the agreement in Nepali", () => {
  it("covers every section of the English one: change a point there, translate it here, then paste the new mark", () => {
    const terms = agreementTerms(parties({ email: "a@b.c", supportPhone: "9800000000" }));
    const ne = agreementInNepali(terms);
    const stale = terms.filter((section, at) => ne[at] === section).map((section) => `${section.heading}: mark "${sectionMark(section)}"`);

    expect(stale).toEqual([]);
    expect(ne[7].points[0]).toContain("9800000000 वा a@b.c");
    expect(ne[9].points[0]).toContain("a@b.c");
  });

  it("marks the same text the same whatever the contact is", () => {
    const [a, b] = ["x@y.z", "info@hostelpalika.com"].map((email) => agreementTerms(parties({ email, supportPhone: "" })).map(sectionMark));
    expect(a).toEqual(b);
  });

  it("falls back to English for a section that changed", () => {
    const terms = agreementTerms(parties({ email: "", supportPhone: "" }));
    const changed = { ...terms[0], points: [...terms[0].points.slice(1), "Something new."] };
    expect(agreementInNepali([changed])[0]).toBe(changed);
  });
});
