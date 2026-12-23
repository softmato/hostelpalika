import { NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const brands = vi.hoisted(() => ({ rows: [{ web: { host: "portal.wow.test" } }, { web: { host: "demo.hostelpalika.com" } }] }));

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@hostel/db/models/NativeBrand", () => ({ NativeBrandModel: { find: () => ({ lean: async () => brands.rows }) } }));

import { applySessionCookies, clearSessionCookies } from "@/lib/session-cookies";

const lines = (response: NextResponse) => response.headers.getSetCookie();
const on = (host: string, extra = {}) => ({ headers: new Headers({ host, ...extra }) });
const ours = on("hostelpalika.com");
const tokens = { accessToken: "a", refreshToken: "r" };

afterEach(() => vi.unstubAllEnvs());

describe("COOKIE_DOMAIN", () => {
  it("unset: nothing carries a Domain and no extra lines are written", async () => {
    vi.stubEnv("COOKIE_DOMAIN", "");
    const written = lines(await applySessionCookies(ours, NextResponse.json({}), tokens));

    expect(written.some((line) => /domain=/i.test(line))).toBe(false);
    expect(written.filter((line) => line.startsWith("hostelpalika_access_token="))).toHaveLength(1);
  });

  it("set: expires the host-only copies first, then writes the widened pair", async () => {
    vi.stubEnv("COOKIE_DOMAIN", ".hostelpalika.com");
    const written = lines(await applySessionCookies(ours, NextResponse.json({}), tokens));

    expect(written[0]).toMatch(/^hostelpalika_access_token=; Path=\/; Max-Age=0/);
    expect(written[1]).toMatch(/^hostelpalika_refresh=; Path=\/; Max-Age=0/);
    expect(written[0]).not.toMatch(/domain=/i);
    expect(written.find((line) => line.startsWith("hostelpalika_access_token=a"))).toMatch(
      /Domain=\.hostelpalika\.com/,
    );
    expect(written.find((line) => line.startsWith("hostelpalika_refresh=r"))).toMatch(
      /Domain=\.hostelpalika\.com/,
    );
    // Old cookies only ever existed host-only; a Domain would miss them.
    expect(written.find((line) => line.startsWith("hostelhub_access_token="))).not.toMatch(/domain=/i);
  });

  it("set: a reuse-window refresh leaves the refresh cookie alone", async () => {
    vi.stubEnv("COOKIE_DOMAIN", ".hostelpalika.com");
    const written = lines(await applySessionCookies(ours, NextResponse.json({}), { accessToken: "a", refreshToken: null }));

    expect(written.some((line) => line.startsWith("hostelpalika_refresh="))).toBe(false);
  });

  it("set: sign-out reaches both copies", async () => {
    vi.stubEnv("COOKIE_DOMAIN", ".hostelpalika.com");
    const access = lines(await clearSessionCookies(ours, NextResponse.json({}))).filter((line) =>
      line.startsWith("hostelpalika_access_token="),
    );

    expect(access).toHaveLength(2);
    expect(access.filter((line) => /domain=/i.test(line))).toHaveLength(1);
  });

  it("on a client's address: every cookie is for that exact name, whoever asks for them", async () => {
    vi.stubEnv("COOKIE_DOMAIN", "");
    const alone = [
      lines(await applySessionCookies(ours, NextResponse.json({}), tokens)),
      lines(await clearSessionCookies(ours, NextResponse.json({}))),
    ].map((written) => written.map((line) => line.replace(/Expires=[^;]+/, "")));

    vi.stubEnv("COOKIE_DOMAIN", ".hostelpalika.com");
    for (const request of [on("portal.wow.test"), on("api.hostelpalika.com", { "x-brand-host": "portal.wow.test" })]) {
      const written = [
        lines(await applySessionCookies(request, NextResponse.json({}), tokens)),
        lines(await clearSessionCookies(request, NextResponse.json({}))),
      ].map((all) => all.map((line) => line.replace(/Expires=[^;]+/, "")));

      expect(written).toEqual(alone);
    }

    // A name of ours is sent the shared pair anyway: it keeps to that one, not to two of a name.
    expect(lines(await applySessionCookies(on("demo.hostelpalika.com"), NextResponse.json({}), tokens)).join("\n")).toMatch(/access_token=a;.*domain=\.hostelpalika\.com/i);
  });
});
