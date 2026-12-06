import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

import type { PublicHostel } from "@/app/_components/public-hostel-data";
import { hostelTypeLabel } from "@/lib/hostel-locations";

export type FaqEntry = { answer: string; question: string };

const npr = (value: number) => `Rs ${Math.round(value).toLocaleString("en-IN")}`;

/**
 * The questions people ask about one hostel, answered only from its own data.
 * One list feeds both the visible "Quick facts" block and the FAQPage markup, so
 * the two can never disagree (markup must match what the page shows). A question
 * with no data behind it is left out rather than answered vaguely. **Pure.**
 */
export function hostelFaq(hostel: PublicHostel): FaqEntry[] {
  const name = hostel.name;
  const out: FaqEntry[] = [];
  const min = hostel.pricing?.monthlyRentMin ?? 0;
  const max = hostel.pricing?.monthlyRentMax ?? 0;

  if (min > 0) {
    const range = max > min ? `from ${npr(min)} to ${npr(max)}` : `from ${npr(min)}`;
    const admission = hostel.pricing?.admissionFee ? ` The admission fee is ${npr(hostel.pricing.admissionFee)}, paid once.` : "";
    out.push({ answer: `Monthly rent at ${name} is ${range}, depending on the room.${admission}`, question: `How much is the rent at ${name}?` });
  }

  const type = hostelTypeLabel(hostel.hostelType).toLowerCase();
  out.push({ answer: `${name} is a ${type}.`, question: `Is ${name} a boys or girls hostel?` });

  const place = [hostel.location.address, hostel.location.area, hostel.location.city]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(", ");
  if (place) {
    const near = hostel.location.landmark ? `, near ${hostel.location.landmark}` : "";
    out.push({ answer: `${name} is at ${place}${near}.`, question: `Where is ${name}?` });
  }

  const meals = hostel.food?.mealsPerDay ?? 0;
  const included = hostel.roomConfigurations?.some((room) => room.mealInclusion === "Included");
  if (meals > 0 || included) {
    const kinds = [hostel.food?.hasVeg ? "veg" : "", hostel.food?.hasNonVeg ? "non-veg" : ""].filter(Boolean).join(" and ");
    const count = meals > 0 ? `${meals} meal${meals === 1 ? "" : "s"} a day` : "Meals";
    out.push({
      answer: `${count}${kinds ? `, ${kinds}` : ""}${included ? ", included in the rent for some rooms" : ""}.`,
      question: `Does ${name} give food?`,
    });
  }

  const rooms = hostel.roomConfigurations ?? [];
  if (rooms.length) {
    const free = rooms.reduce((sum, room) => sum + (room.vacantBeds || 0), 0);
    const kinds = rooms.map((room) => room.roomType).filter(Boolean).join(", ");
    out.push({
      answer: `${free > 0 ? `${free} bed${free === 1 ? " is" : "s are"} free right now.` : "No beds are free right now."} Rooms: ${kinds}.`,
      question: `Are beds available at ${name}?`,
    });
  }

  if (hostel.facilities.length) {
    out.push({ answer: `${hostel.facilities.slice(0, 10).join(", ")}.`, question: `What facilities does ${name} have?` });
  }

  out.push({
    answer: `Call or message the hostel from this page, or book a bed online on ${PLATFORM_NAME} where the hostel takes bookings.`,
    question: `How do I book a bed at ${name}?`,
  });

  return out;
}
