import type { ResidentDetails } from "@/lib/residents/resident-details.validation";

/**
 * The admission form as flat answers, one text per box — how the Residents
 * page's form and the existing-residents sheet both hold it — and back.
 */

export const GENDER_OPTIONS = [
  ["MALE", "Male"],
  ["FEMALE", "Female"],
  ["OTHER", "Other"],
] as const;
export const FOOD_OPTIONS = [
  ["VEG", "Vegetarian"],
  ["EGGETARIAN", "Only egg"],
  ["NON_VEG", "Non-veg"],
] as const;
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const RESIDENT_TYPES = [
  ["STUDENT", "Student"],
  ["WORKING_PROFESSIONAL", "Working professional"],
  ["OTHER", "Other"],
] as const;
export const FAMILY = [
  ["father", "Father", "Father's name"],
  ["mother", "Mother", "Mother's name"],
  ["spouse", "Spouse", "Spouse name"],
] as const;

const PLAIN = [
  "bloodGroup",
  "citizenshipIssuedAt",
  "citizenshipIssuedOn",
  "citizenshipNo",
  "classTime",
  "dateOfBirth",
  "district",
  "food",
  "gender",
  "institution",
  "levelOfStudy",
  "medicalNotes",
  "municipality",
  "signature",
  "stayDuration",
  "tole",
  "wardNo",
] as const;

/** The form's answers as the server's `details`; blank boxes are left out, and a person with no name is nobody. */
export function detailsFromAnswers(answer: (key: string) => string | undefined): ResidentDetails | undefined {
  const v = (key: string) => answer(key)?.trim() || undefined;
  const plain = Object.fromEntries(PLAIN.flatMap((key) => (v(key) ? [[key, v(key)]] : [])));
  const family = FAMILY.filter(([key]) => (v(`${key}Name`) ?? "").length >= 2).map(([key, relation]) => ({
    name: v(`${key}Name`)!,
    occupation: v(`${key}Occupation`),
    phone: v(`${key}Phone`),
    relation,
  }));
  const local = v("localName");
  const localGuardian =
    local && local.length >= 2
      ? {
          address: v("localAddress"),
          name: local,
          occupation: v("localOccupation"),
          phone: v("localPhone"),
          relation: (v("localRelation") ?? "").length >= 2 ? v("localRelation")! : "Local guardian",
        }
      : undefined;

  if (Object.keys(plain).length === 0 && family.length === 0 && !localGuardian) return undefined;

  // Selects hold fixed options; the server's schema still checks each value.
  return { ...plain, family, ...(localGuardian ? { localGuardian } : {}) } as ResidentDetails;
}

/** `detailsFromAnswers` read back into boxes. */
export function answersFromDetails(details: ResidentDetails | null | undefined): Record<string, string> {
  if (!details) return {};

  const answers: Record<string, string | undefined> = Object.fromEntries(PLAIN.map((key) => [key, details[key]]));

  for (const [key, relation] of FAMILY) {
    const person = details.family?.find((candidate) => candidate.relation === relation);

    answers[`${key}Name`] = person?.name;
    answers[`${key}Occupation`] = person?.occupation;
    answers[`${key}Phone`] = person?.phone;
  }

  answers.localName = details.localGuardian?.name;
  answers.localRelation = details.localGuardian?.relation;
  answers.localPhone = details.localGuardian?.phone;
  answers.localOccupation = details.localGuardian?.occupation;
  answers.localAddress = details.localGuardian?.address;

  return Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, value ?? ""]));
}

/** A form's family and local guardian as the resident's own contact records — what the app writes too. */
export function detailsContacts(details: ResidentDetails | null | undefined) {
  const longEnough = (phone?: string) => (phone ?? "").replace(/\D/g, "").length >= 7;
  const guardians = (details?.family ?? [])
    .filter((person) => longEnough(person.phone))
    .map((person, index) => {
      const [firstName = "", ...rest] = (person.name ?? "").trim().split(/\s+/);

      return {
        firstName,
        isPrimary: index === 0,
        // The same split the app makes: a one-word name is both.
        lastName: rest.join(" ") || firstName,
        phone: person.phone!,
        relation: person.relation,
      };
    });
  const local = details?.localGuardian;
  const emergencyContact =
    local && longEnough(local.phone)
      ? { isPrimary: true, name: local.name, phone: local.phone!, relation: local.relation }
      : null;

  return { emergencyContact, guardians };
}
