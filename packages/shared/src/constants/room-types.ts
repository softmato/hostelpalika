/** A bathroom variant is a separate inventory and pricing row, not a hostel amenity. */
export const ROOM_TYPE_OPTIONS = [
  "Single Room",
  "Single Room — Attached Bathroom",
  "Double Sharing",
  "Double Sharing — Attached Bathroom",
  "Triple Sharing",
  "Triple Sharing — Attached Bathroom",
  "Four Sharing",
  "Four Sharing — Attached Bathroom",
  "Dormitory",
  "Dormitory — Attached Bathroom",
];

/**
 * Whole units let to one resident — a studio, a flat (docs/PLANS_BRANCHES_SHORT_STAYS.md
 * Phase F). One place a room whatever the name says, and often billed by the night.
 */
/** What a room not for residents is used as; "Other" lets the owner type their own (HostelRoom.usedAs). */
export const ROOM_USES = ["Office room", "Staff room", "Canteen", "Kitchen", "Store room"];

export const UNIT_TYPE_OPTIONS = ["Studio Apartment", "1 BHK", "2 BHK", "3 BHK", "Apartment"];

export const BEDS_BY_ROOM_TYPE: Record<string, number> = Object.fromEntries(
  (
    [
      ["Single Room", 1],
      ["Double Sharing", 2],
      ["Triple Sharing", 3],
      ["Four Sharing", 4],
    ] as const
  ).flatMap(([name, beds]) => [
    [name, beds] as const,
    [`${name} — Attached Bathroom`, beds] as const,
  ]),
);

/**
 * What a room type is called on screen and on paper (field review B1). The
 * stored value stays the key — rate card, capacity and photos match on it —
 * so only display goes through here. A type the owner typed passes unchanged;
 * the old enum spelling ("DOUBLE_SHARING") reads as its type.
 */
const ROOM_TYPE_NAMES: Record<string, string> = {
  "double sharing": "Double Sharing Room",
  "four sharing": "Four Sharing Room",
  single: "Single Sitter Room",
  "single room": "Single Sitter Room",
  "three sharing": "Three Sharing Room",
  "triple sharing": "Triple Sharing Room",
  "two sharing": "Two Sharing Room",
};

export function roomTypeLabel(roomType: string | null | undefined) {
  if (!roomType) return "";

  const [base, ...rest] = roomType.split(" — ");
  const name = ROOM_TYPE_NAMES[base.replaceAll("_", " ").trim().toLowerCase()];

  return name ? [name, ...rest].join(" — ") : roomType.replaceAll("_", " ");
}

const BED_WORDS: Record<string, number> = { single: 1, double: 2, two: 2, triple: 3, three: 3, four: 4, quad: 4, five: 5, six: 6, dorm: 6, dormitory: 6 };

/**
 * Beds in one room of a type, read off its name — "Double Sharing" → 2,
 * "6 Sharing" → 6. Dormitory, uncounted, is 6. Only the starting guess: the owner
 * sets the real count on the room type, so read an existing type with `bedsOfType`.
 */
export function bedsForRoomType(roomType: string) {
  if (BEDS_BY_ROOM_TYPE[roomType]) return BEDS_BY_ROOM_TYPE[roomType];

  const counted = /\b(\d{1,2})\b/.exec(roomType);
  if (counted) return Math.max(1, Number(counted[1]));

  const word = roomType.toLowerCase().split(/[^a-z]+/).find((part) => BED_WORDS[part]);
  return word ? BED_WORDS[word] : 1;
}

/** Most things one room type or shared space lists as being inside it. */
export const ROOM_ITEMS_LIMIT = 30;

/** Quick picks for what is inside a room, and inside a gym or a hall. */
export const ROOM_ITEM_IDEAS = ["AC", "Fan", "Wardrobe", "Study table", "Chair", "Mattress", "Window", "Balcony", "TV", "Fridge", "Geyser"];
export const SPACE_ITEM_IDEAS = ["Treadmill", "Dumbbells", "Bench press", "Exercise bike", "Yoga mat", "Mirror", "TV", "Sofa", "Tables", "Chairs", "AC"];

/** Names that read as a place nobody sleeps in: the add form starts those with no beds. */
export function looksShared(name: string) {
  return /\b(gym|jym|fitness|hall|kitchen|canteen|cafe|laundry|library|parking|reception|lounge|terrace|rooftop|garden|office|store ?room|study (room|hall)|prayer|yoga|game ?room|tv room|common room)\b/i.test(name);
}

type TypeBeds = { bedName?: string; bedsPerRoom?: number; roomType: string; unit?: boolean };

/** Places in one room of a type: the owner's count, else the guess from its name. A whole unit is one. */
export function bedsOfType(type: TypeBeds) {
  return type.unit ? 1 : type.bedsPerRoom || bedsForRoomType(type.roomType);
}

/** "2 beds", "1 King Size Bed", "2 King Size Beds". A whole unit's beds are the owner's own words. */
export function bedsLabel(type: TypeBeds) {
  const name = type.bedName?.trim();
  if (type.unit) return name || "Whole unit";

  const beds = bedsOfType(type);
  if (!name) return `${beds} ${beds === 1 ? "bed" : "beds"}`;

  return `${beds} ${name}${beds > 1 && /bed$/i.test(name) ? "s" : ""}`;
}
