import { createHash } from "node:crypto";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { addressOf, googleTrip, leaveForGoogleFromClient, localPath, openTheirs, pressedOpen, startMove, takeMove } from "@hostel/shared/brand/move";

function storage() {
  const kept = new Map<string, string>();

  return { getItem: (key: string) => kept.get(key) ?? null, removeItem: (key: string) => kept.delete(key), setItem: (key: string, value: string) => kept.set(key, value) };
}

const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("location", { assign, hostname: "hostelpalika.com", port: "", protocol: "https:" });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps the secret, sends its hash as the server checks it, and hands the secret out once", async () => {
  const challenge = await startMove("/resident/payments?tab=1");
  const kept = takeMove();

  expect(kept?.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(challenge).toBe(createHash("sha256").update(kept!.secret).digest("base64url"));
  expect(kept?.next).toBe("/resident/payments?tab=1");
  expect(takeMove()).toBeNull();
});

it("goes on only to a page of this site", () => {
  for (const next of ["https://evil.test/", "//evil.test/", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)", "", null]) {
    expect(localPath(next)).toBeNull();
  }
  expect(localPath("/pay/TXN-1#x")).toBe("/pay/TXN-1#x");
});

it("makes an address of a plain name only", () => {
  expect(addressOf("portal.wow.com")).toBe("https://portal.wow.com");
  for (const host of ["portal.wow.com@evil.test", "evil.test/portal.wow.com", "portal.wow.com:81", "", "evil", "a b.test"]) {
    expect(() => addressOf(host)).toThrow();
  }
});

it("remembers for one try which portal was opened from here", () => {
  openTheirs("portal.wow.com", { next: "/resident/payments" });
  expect(assign).toHaveBeenCalledWith("https://portal.wow.com/arrive?next=%2Fresident%2Fpayments");
  expect(pressedOpen("portal.evil.com")).toBe(false);
  expect(pressedOpen("portal.wow.com")).toBe(false);

  openTheirs("portal.wow.com");
  expect(pressedOpen("portal.wow.com")).toBe(true);
});

it("asks Google to answer at our address, for this browser only", async () => {
  Object.assign(location, { hostname: "portal.wow.com" });
  await leaveForGoogleFromClient("web-client", "https://hostelpalika.com", { app: true });
  const asked = new URL(assign.mock.lastCall![0]).searchParams;

  expect(asked.get("redirect_uri")).toBe("https://hostelpalika.com/app");
  expect(googleTrip(asked.get("state"))).toEqual({ app: true, host: "portal.wow.com" });
  expect(asked.get("nonce")).toBe(createHash("sha256").update(takeMove()!.secret).digest("base64url"));
});

it("knows a client's Google sign-in from an ordinary one", () => {
  expect(googleTrip("move:app:Portal.Wow.com")).toEqual({ app: true, host: "portal.wow.com" });
  expect(googleTrip("move:site:portal.wow.com")).toEqual({ app: false, host: "portal.wow.com" });
  expect(googleTrip("1234567890")).toBeNull();
  expect(googleTrip("move:site:portal.wow.com/@evil")).toBeNull();
});
