import { describe, expect, it } from "vitest";

import type { PublicHostel } from "@/app/_components/public-hostel-data";
import { hostelFaq } from "@/lib/hostel-faq";

const base = {
  facilities: ["WiFi", "Hot water"],
  hostelType: "BOYS",
  location: { area: "Baneshwor", city: "Kathmandu" },
  name: "Sunrise Hostel",
  pricing: { monthlyRentMax: 15000, monthlyRentMin: 9000 },
  roomConfigurations: [{ bedsPerRoom: 2, mealInclusion: "Included", monthlyRent: 9000, rooms: 4, roomType: "Double", vacantBeds: 3 }],
} as unknown as PublicHostel;

describe("hostelFaq", () => {
  it("answers only from the hostel's own data", () => {
    const faq = hostelFaq(base);
    const questions = faq.map((entry) => entry.question);

    expect(faq[0].answer).toContain("from Rs 9,000 to Rs 15,000");
    expect(questions).toContain("Where is Sunrise Hostel?");
    expect(faq.find((entry) => entry.question.startsWith("Are beds"))?.answer).toContain("3 beds are free");
    expect(faq.find((entry) => entry.question.startsWith("Does"))?.answer).toContain("included in the rent");
  });

  it("leaves out a question with nothing behind it", () => {
    const bare = { ...base, facilities: [], pricing: {}, roomConfigurations: [] } as unknown as PublicHostel;
    const questions = hostelFaq(bare).map((entry) => entry.question);

    expect(questions.some((q) => q.includes("rent"))).toBe(false);
    expect(questions.some((q) => q.includes("facilities"))).toBe(false);
    expect(questions.some((q) => q.includes("food"))).toBe(false);
  });
});
