/**
 * The PIN pad's rules, as worklets: they run on the UI thread, inside the touch
 * itself, so a busy JS thread cannot hold a digit back (`ui/pin-pad.tsx`).
 */

export const PIN_LENGTH = 4;

export const PIN_KEYS = [
  "1", "2", "3",
  "4", "5", "6",
  "7", "8", "9",
  "finger", "0", "back",
] as const;

export type PinKey = (typeof PIN_KEYS)[number];

/** The key under a point of the 3 × 4 pad; `null` off its edge. */
export function keyAt(x: number, y: number, width: number, height: number): PinKey | null {
  "worklet";
  if (!(x >= 0 && y >= 0 && x < width && y < height)) return null;
  return PIN_KEYS[Math.floor((y / height) * 4) * 3 + Math.floor((x / width) * 3)];
}

/**
 * The digits after `key`. A full pad takes nothing, not even delete: those four
 * are already being checked, and the verdict empties it.
 */
export function nextDigits(digits: string, key: PinKey | null) {
  "worklet";
  if (key === null || key === "finger" || digits.length >= PIN_LENGTH) return digits;
  return key === "back" ? digits.slice(0, -1) : digits + key;
}
