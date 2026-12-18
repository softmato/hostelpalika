/**
 * `Study Sanjal Hostel`, `Study Sanjal`, `study-sanjal hostel.` → one key.
 *
 * Case, punctuation, spacing and the generic words a hostel name is padded
 * with are dropped, because those are exactly the ways the same building gets
 * typed twice by two agents — or by one agent on two visits.
 */
export function hostelNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9ऀ-ॿ]+/g, " ")
    .replace(/\b(hostel|hostels|pg|boys|girls|home|house|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The words that tell a hostel apart: its key, with "branch" dropped too. */
export function hostelNameWords(name: string): string[] {
  return hostelNameKey(name)
    .split(" ")
    .filter((word) => word !== "" && word !== "branch");
}

/**
 * Do two names point at the same hostel? The same words, or one is the start
 * of the other with at least two words of it: `Wow Residency` and `Wow
 * Residency-Thapathali Branch`. **Pure.**
 */
export function hostelNamesLookAlike(a: string, b: string): boolean {
  let short = hostelNameWords(a);
  let long = hostelNameWords(b);

  if (short.length > long.length) [short, long] = [long, short];
  if (short.length === 0 || (short.length < 2 && short.length !== long.length)) return false;

  return short.every((word, index) => word === long[index]);
}
