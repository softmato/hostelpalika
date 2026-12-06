/**
 * How complete a hostel's public profile is: the checks a student's questions
 * turn on, each worth the same. It orders the directory after the plan badge
 * (a fuller page answers more, and search engines rank fuller pages higher) and
 * it is the owner's checklist of what to add. Read from the listing's own card
 * fields, so it needs no stored score. The Go port is `hostels/score.go`; keep
 * the two in step. **Pure.**
 */
export type ProfileInput = {
  arrivalGuide?: { note?: string | null; photoUrl?: string | null } | null;
  contact?: { phone?: string | null } | null;
  description?: string | null;
  facilities?: string[] | null;
  food?: { mealsPerDay?: number | null } | null;
  location?: { address?: string | null; landmark?: string | null } | null;
  photos?: Array<{ kind?: string | null }> | null;
  roomConfigurations?: Array<{ monthlyRent?: number | null }> | null;
  rules?: string[] | null;
};

export const PROFILE_CHECKS = [
  { key: "photos", label: "Add at least 5 photos" },
  { key: "roomPhoto", label: "Add a photo of a room" },
  { key: "description", label: "Write a description of at least 150 letters" },
  { key: "rooms", label: "Add room types with their rent" },
  { key: "facilities", label: "List at least 5 facilities" },
  { key: "food", label: "Say how many meals a day you give" },
  { key: "gate", label: "Show visitors how to find your gate" },
  { key: "rules", label: "Add your hostel rules" },
  { key: "phone", label: "Add a contact phone" },
  { key: "address", label: "Add the street address or a landmark" },
] as const;

export type ProfileCheck = (typeof PROFILE_CHECKS)[number]["key"];

function passes(hostel: ProfileInput, key: ProfileCheck) {
  switch (key) {
    case "photos":
      return (hostel.photos?.length ?? 0) >= 5;
    case "roomPhoto":
      return Boolean(hostel.photos?.some((photo) => photo.kind === "ROOM"));
    case "description":
      return (hostel.description?.trim().length ?? 0) >= 150;
    case "rooms":
      return Boolean(hostel.roomConfigurations?.some((room) => (room.monthlyRent ?? 0) > 0));
    case "facilities":
      return (hostel.facilities?.length ?? 0) >= 5;
    case "food":
      return (hostel.food?.mealsPerDay ?? 0) > 0;
    case "gate":
      return Boolean(hostel.arrivalGuide?.note?.trim() || hostel.arrivalGuide?.photoUrl?.trim());
    case "rules":
      return (hostel.rules?.length ?? 0) > 0;
    case "phone":
      return Boolean(hostel.contact?.phone?.trim());
    case "address":
      return Boolean(hostel.location?.address?.trim() || hostel.location?.landmark?.trim());
  }
}

/** The score out of 100 and the checks still to do, in checklist order. */
export function profileScore(hostel: ProfileInput) {
  const missing = PROFILE_CHECKS.filter((check) => !passes(hostel, check.key));

  return {
    missing: missing.map((check) => ({ key: check.key, label: check.label })),
    score: Math.round((100 * (PROFILE_CHECKS.length - missing.length)) / PROFILE_CHECKS.length),
  };
}

/**
 * How well a hostel's name answers a search: 2 the whole name, 1 part of it,
 * 0 not at all. Sorted first, so searching a hostel by name finds it whatever
 * its plan. **Pure.**
 */
export function nameMatch(name: string, q: string | undefined) {
  const want = q?.trim().toLowerCase();
  if (!want) return 0;
  const have = name.trim().toLowerCase();

  return have === want ? 2 : have.includes(want) ? 1 : 0;
}
