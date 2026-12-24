import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Role } from "@/lib/roles";
import { proxy } from "@/proxy";

const SECRET = "test-access-secret-at-least-32-characters";

async function open(
  path: string,
  role: Role,
  { claims = {}, headers = {}, origin = "https://site.test" }: {
    claims?: Record<string, unknown>;
    headers?: Record<string, string>;
    origin?: string;
  } = {},
) {
  const token = await new SignJWT({ role, sessionId: "s1", tokenType: "access", ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("u1")
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(SECRET));

  return proxy(
    new NextRequest(`${origin}${path}`, {
      headers: { cookie: `hostelpalika_access_token=${token}`, ...headers },
    }),
  );
}

/** What Next hands the render: `x-middleware-request-<name>` on a `NextResponse.next`. */
const renderHeader = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`);

describe("a superadmin in a hostel's portal", () => {
  beforeEach(() => {
    vi.stubEnv("JWT_ACCESS_SECRET", SECRET);
    vi.stubEnv("AUTH_BYPASS", "");
  });

  it("is let through with the hostel named from the address, not from the client", async () => {
    const response = await open("/green-view/admin/rooms", Role.SUPERADMIN, { headers: { "x-hostel-id": "other" } });

    expect(response.headers.get("location")).toBeNull();
    expect(renderHeader(response, "x-hostel-id")).toBe("green-view");
  });

  it("still owes the app-lock PIN", async () => {
    const response = await open("/green-view/admin/rooms", Role.SUPERADMIN, { claims: { lockPin: true } });

    expect(new URL(response.headers.get("location")!).pathname).toBe("/unlock");
  });

  it("follows a /hostel-admin link back into the hostel it was clicked in", async () => {
    const inside = await open("/hostel-admin/payments?tab=due", Role.SUPERADMIN, {
      headers: { referer: "https://site.test/green-view/admin/dashboard" },
    });
    const elsewhere = await open("/hostel-admin/payments", Role.SUPERADMIN, {
      headers: { referer: "https://evil.test/green-view/admin/dashboard" },
    });

    expect(inside.headers.get("location")).toBe("https://site.test/green-view/admin/payments?tab=due");
    expect(new URL(elsewhere.headers.get("location")!).pathname).toBe("/platform/dashboard");
  });

  it("follows it in the container too, where Next's own address is not the site's", async () => {
    for (const screen of ["billing", "kyc"]) {
      const response = await open(`/hostel-admin/${screen}`, Role.SUPERADMIN, {
        headers: { host: "hostelpalika.com", referer: "https://hostelpalika.com/green-view/admin/dashboard" },
        origin: "https://0.0.0.0:3000",
      });

      expect(new URL(response.headers.get("location")!).pathname).toBe(`/green-view/admin/${screen}`);
    }
  });

  it("opens the portal for nobody else", async () => {
    const moderator = await open("/green-view/admin/rooms", Role.PLATFORM_MODERATOR);
    const owner = await open("/green-view/admin/rooms", Role.HOSTEL_ADMIN);

    expect(new URL(moderator.headers.get("location")!).pathname).toBe("/platform/dashboard");
    expect(owner.headers.get("location")).toBeNull();
    expect(renderHeader(owner, "x-hostel-id")).toBeNull();
  });
});
