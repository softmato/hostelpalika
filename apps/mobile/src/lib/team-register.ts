import { RULES_TEMPLATES } from "@/lib/hostel-registration";

/** The field agent's registration form: its steps, what each still needs, and what is sent. */

export const STEPS = ["Owner & hostel", "Place", "Rooms & fees", "Photos & facilities", "Plan & payment"] as const;

export type RegisterRoom = { bedsPerRoom: number; monthlyRent: number; rooms: number; roomType: string; vacantBeds: number };

export type RegisterForm = {
  address: string;
  admissionFee: number;
  alternatePhone: string;
  /** Null until typed: the platform's setup fee stands in. */
  amount: number | null;
  area: string;
  city: string;
  cycle: "annual" | "halfYearly" | "monthly";
  description: string;
  email: string;
  facilities: string[];
  formFee: number;
  hostelName: string;
  hostelType: string;
  ownerName: string;
  phone: string;
  photos: { kind: "EXTERIOR" | "INTERIOR" | "ROOM"; roomType?: string; url: string }[];
  pin: { lat: number; lng: number } | null;
  planId: string;
  province: string;
  reference: string;
  referralDiscount: number;
  rooms: RegisterRoom[];
  /** A house-rules template's id. */
  rules: string;
  securityDeposit: number;
};

export const blankForm: RegisterForm = {
  address: "",
  admissionFee: 0,
  alternatePhone: "",
  amount: null,
  area: "",
  city: "Kathmandu",
  cycle: "monthly",
  description: "",
  email: "",
  facilities: [],
  formFee: 0,
  hostelName: "",
  hostelType: "BOYS",
  ownerName: "",
  phone: "",
  photos: [],
  pin: null,
  planId: "",
  province: "",
  reference: "",
  referralDiscount: 0,
  rooms: [],
  rules: "",
  securityDeposit: 0,
};

const digits = (value: string) => value.replace(/\D/g, "").length;

/** The first thing this step still needs, in words, or null when it can move on. */
export function firstProblem(step: number, form: RegisterForm, money: { amount: number; maxFee: number }): string | null {
  switch (step) {
    case 0:
      if (form.ownerName.trim().length < 2) return "Enter the owner's name.";
      if (digits(form.phone) < 7) return "Enter the owner's phone number.";
      if (form.alternatePhone.trim() && digits(form.alternatePhone) < 7) return "The second phone needs at least 7 digits.";
      if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return "That is not a valid email address.";
      if (form.hostelName.trim().length < 2) return "Enter the hostel's name.";
      return null;
    case 1:
      if (form.area.trim().length < 2) return "Enter the area.";
      if (form.city.trim().length < 2) return "Enter the city.";
      return null;
    case 2: {
      if (!form.rooms.length) return "Add at least one room type.";
      const names = form.rooms.map((room) => room.roomType);
      if (names.some((name) => !name)) return "Pick the type of each room.";
      if (new Set(names).size !== names.length) return "Each room type goes in once.";
      if (form.rooms.some((room) => room.rooms < 1 || room.bedsPerRoom < 1)) return "Every type needs a number of rooms and beds.";
      if (form.rooms.some((room) => room.vacantBeds > room.rooms * room.bedsPerRoom)) return "Free beds cannot be more than the beds.";
      if (form.rooms.some((room) => room.monthlyRent <= 0)) return "Enter the monthly rent of each type.";
      if (form.referralDiscount > form.admissionFee) return "The referral discount cannot be more than the admission fee.";
      return null;
    }
    case 4:
      if (!form.planId) return "Pick the plan.";
      if (money.amount < 1 || money.amount > money.maxFee) return "The setup fee is out of range.";
      return null;
    default:
      return null;
  }
}

const text = (value: string) => value.trim() || undefined;

export function registerPayload(form: RegisterForm, amount: number): Record<string, unknown> {
  const rents = form.rooms.map((room) => room.monthlyRent);
  const types = new Set(form.rooms.map((room) => room.roomType));
  const sum = (count: (room: RegisterRoom) => number) => form.rooms.reduce((total, room) => total + count(room), 0);

  return {
    alternatePhone: text(form.alternatePhone),
    applicant: { email: text(form.email), name: form.ownerName.trim(), phone: form.phone.trim() },
    capacitySummary: {
      totalBeds: sum((room) => room.rooms * room.bedsPerRoom),
      totalRooms: sum((room) => room.rooms),
      vacantBeds: sum((room) => room.vacantBeds),
    },
    contact: { email: text(form.email), phone: form.phone.trim() },
    description: text(form.description),
    facilities: form.facilities,
    hostelType: form.hostelType,
    location: {
      address: text(form.address),
      area: form.area.trim(),
      city: form.city.trim(),
      province: text(form.province),
      ...(form.pin ? { ...form.pin, locationSource: "MANUAL" } : {}),
    },
    name: form.hostelName.trim(),
    payment: { amount, method: "CASH", reference: text(form.reference) },
    // A photo of a type that was removed again goes in as an inside shot, not refused.
    photos: form.photos.map((photo) =>
      photo.kind === "ROOM" && !types.has(photo.roomType ?? "") ? { kind: "INTERIOR", url: photo.url } : { ...photo },
    ),
    plan: { cycle: form.cycle, planId: form.planId },
    pricing: {
      admissionFee: form.admissionFee,
      currency: "NPR",
      formFee: form.formFee,
      monthlyRentMax: Math.max(...rents),
      monthlyRentMin: Math.min(...rents),
    },
    referralAdmissionDiscount: form.referralDiscount,
    roomConfigurations: form.rooms.map((room) => ({ ...room, mealInclusion: "Included" })),
    roomTypes: [...types],
    rules: (RULES_TEMPLATES.find((row) => row.id === form.rules)?.body ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
    securityDeposit: form.securityDeposit,
  };
}
