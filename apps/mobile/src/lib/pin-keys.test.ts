import { expect, it } from "vitest";

import { keyAt, nextDigits, PIN_KEYS } from "./pin-keys";

it("finds every key from its own middle", () => {
  const hit = PIN_KEYS.map((_, i) => keyAt((i % 3) * 100 + 50, Math.floor(i / 3) * 72 + 36, 300, 288));
  expect(hit).toEqual([...PIN_KEYS]);
});

it("ignores a finger outside the pad", () => {
  for (const [x, y] of [[-1, 10], [300, 10], [10, -1], [10, 288]]) expect(keyAt(x, y, 300, 288)).toBeNull();
});

it("types, deletes, and shuts at four", () => {
  expect(nextDigits("12", "3")).toBe("123");
  expect(nextDigits("12", "back")).toBe("1");
  expect(nextDigits("", "back")).toBe("");
  expect(nextDigits("12", "finger")).toBe("12");
  expect(nextDigits("12", null)).toBe("12");
  expect(nextDigits("1234", "5")).toBe("1234");
  expect(nextDigits("1234", "back")).toBe("1234");
});
