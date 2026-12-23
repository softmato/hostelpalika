/** One number however it was written: 98-41234567 and +977 9841234567 are the same person's (MV-10). */
export function phoneKey(raw: string): string {
  const digits = raw.replace(/\D/g, "");

  return digits.length >= 10 ? digits.slice(-10) : raw.trim();
}

/** The ways one Nepali number is commonly written, for an exact match. */
export function phoneVariants(raw: string): string[] {
  const key = phoneKey(raw);

  return key.length === 10 && /^\d+$/.test(key)
    ? [raw.trim(), key, `+977${key}`, `+977 ${key}`, `977${key}`]
    : [raw.trim()];
}
