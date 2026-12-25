import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CLIENT_BRAND_COOKIE } from "@/lib/client-brand";
import type { BrandAnswer } from "@/lib/client-brand-server";
import { Role } from "@/lib/roles";
import { COOK_NAV, GUARDIAN_NAV, HOSTEL_ADMIN_NAV, hostelAdminNavForSlug, navOnClientAddress, overallAdminNav, RESIDENT_NAV } from "@/lib/portal-nav";
import { isClientPage, isClientScreen } from "@/lib/route-access";
import { webManifest } from "@/lib/web-manifest";

const answers = vi.hoisted(() => ({ byHost: {} as Record<string, BrandAnswer | null> }));

vi.mock("@/lib/client-brand-server", () => ({ brandAt: async (host: string) => answers.byHost[host] ?? null }));

vi.mock("@/lib/seo-config", () => ({ loadSeo: async () => ({}), resolveSeoPage: () => ({ description: "Ours" }) }));

import { proxy } from "@/proxy";

const SECRET = "test-access-secret-at-least-32-characters";
const APP = path.join(import.meta.dirname, "app");
const WOW = {
  androidUrl: null, color: "#123456", iconUrl: null, iosUrl: null, logoUrl: "https://cdn.test/wow.png",
  name: "Wow Residency", shortName: "Wow", supportEmail: null, supportPhone: null,
};

/** Every page and file route under `app`, as an address: `/pay/[reference]` is `/pay/x`. */
function routes(folder = APP, address = ""): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      if (folder === APP && (entry.name === "api" || entry.name === "client")) return [];
      const part = entry.name.startsWith("(") ? "" : `/${entry.name.replace(/^\[.*\]$/, "x")}`;
      return routes(path.join(folder, entry.name), address + part);
    }
    return /^(page|route)\.tsx?$/.test(entry.name) ? [address || "/"] : [];
  });
}

async function open(address: string, { host = "portal.wow.test", method = "GET", role, headers = {} }: { host?: string; method?: string; role?: Role; headers?: Record<string, string> } = {}) {
  const token = role && (await new SignJWT({ role, sessionId: "s1", tokenType: "access" })
    .setProtectedHeader({ alg: "HS256" }).setSubject("u1").setExpirationTime("5m").sign(new TextEncoder().encode(SECRET)));

  return proxy(new NextRequest(`https://${host}${address}`, {
    method,
    headers: { host, ...(token ? { cookie: `hostelpalika_access_token=${token}` } : {}), ...headers },
  }));
}

const sentTo = (response: Response) => {
  const location = response.headers.get("location");
  return location && new URL(location, "https://portal.wow.test").pathname;
};

/** What the API says of a session on this client's address. */
const whoAmI = vi.fn(async () => new Response("{}"));

beforeEach(() => {
  vi.stubGlobal("fetch", whoAmI);
  vi.stubEnv("JWT_ACCESS_SECRET", SECRET);
  vi.stubEnv("AUTH_BYPASS", "");
  vi.stubEnv("APP_URL", "https://hostelpalika.com");
  answers.byHost = {
    "portal.off.test": { brand: null, state: "OFF" },
    "portal.soon.test": { brand: null, state: "PREVIEW" },
    "portal.wow.test": { brand: WOW, state: "LIVE" },
  };
});

describe("a client's own address", () => {
  it("has the sign-in screens, the links people are sent, and the portals; every other page goes to login", async () => {
    const all = [...new Set(routes())].sort();
    const there: string[] = [];

    for (const address of all) {
      const response = await open(address);
      const to = sentTo(response);

      expect(response.headers.get("x-robots-tag"), address).toContain("noindex");
      if (isClientPage(address)) {
        there.push(address);
        // A portal page asks for a sign-in; a screen a link opens is drawn in the client's name.
        const drawn = response.headers.get("x-middleware-rewrite");
        if (isClientScreen(address)) expect(drawn && new URL(drawn).pathname, address).toBe(`/client${address}`);
        else if (address !== "/get-app") expect(to, address).toBe("/login");
      } else if (!/\.[a-z]+$/.test(address)) {
        expect(to, address).toBe("/login");
      }
    }

    expect(there.filter((address) => !/^\/(hostel-admin|resident|guardian|cook|x\/admin)(\/|$)/.test(address))).toEqual([
      "/account/privacy", "/arrive", "/cancel-deletion", "/checkout/return", "/cook-invite", "/email-preferences", "/get-app",
      "/guardian-invite", "/join/apply/x", "/join/x", "/leave", "/login", "/pay/x", "/reset-password", "/resident-activation",
      "/resident-id/x", "/unlock", "/verify-email", "/verify-receipt",
    ]);
  });

  it("has every file of ours that a page may draw, and no page with a dot in its address", async () => {
    const files = readdirSync(path.join(process.cwd(), "public"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(path.join(process.cwd(), "public"), path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
      .filter((file) => file !== "app/index.html" && !file.includes("apple-app-site") && /\.[a-z0-9]+$/i.test(file));

    expect(files.length).toBeGreaterThan(50);
    for (const file of files) expect(sentTo(await open(`/${file}`)), file).toBeNull();
    for (const page of ["/ref/a.b", "/hostels/a.b", "/c/a.b", "/community/posts/a.b"]) expect(sentTo(await open(page)), page).toBe("/login");
  });

  it("draws each of those screens from a page of its own", () => {
    for (const address of new Set(routes())) {
      if (!isClientScreen(address)) continue;
      const parts = address.split("/").slice(1);
      const folder = parts.reduce((at, part) => {
        const name = part === "x" ? readdirSync(at).find((entry) => entry.startsWith("["))! : part;
        return path.join(at, name);
      }, path.join(APP, "client"));

      expect(existsSync(path.join(folder, "page.tsx")), address).toBe(true);
    }
  });

  it("has no page, menu row or search result about HostelPalika's community and referrals", async () => {
    const ours = ["/hostel-admin/community", "/hostel-admin/referrals", "/wow/admin/community", "/resident/referral", "/resident/bookings/b1"];
    for (const address of ours) expect(sentTo(await open(address, { role: Role.HOSTEL_ADMIN })), address).toBe("/login");

    const menu = [HOSTEL_ADMIN_NAV, hostelAdminNavForSlug("wow"), overallAdminNav(), RESIDENT_NAV, GUARDIAN_NAV, COOK_NAV].map(navOnClientAddress);
    const rows = menu.flat().flatMap((group) => group.items.flatMap((item) => [item, ...(item.children ?? [])])).map((item) => item.href);
    expect(rows.length).toBeGreaterThan(50);
    expect(rows.filter((href) => !isClientPage(href))).toEqual([]);
    for (const kept of ["/wow/admin/rooms", "/wow/admin/billing", "/resident/payments", "/guardian/dashboard", "/cook"]) expect(rows).toContain(kept);
  });

  it("sends each person to their own portal, and nobody into ours", async () => {
    expect(sentTo(await open("/login", { role: Role.RESIDENT }))).toBe("/resident/dashboard");
    expect(sentTo(await open("/login", { role: Role.COOK }))).toBe("/cook");
    expect(sentTo(await open("/login", { role: Role.SUPERADMIN }))).toBeNull();
    expect(sentTo(await open("/platform/dashboard", { role: Role.SUPERADMIN }))).toBe("/login");
  });

  it("shows the sign-in screen to a session of another hostel, instead of going round in circles", async () => {
    whoAmI.mockResolvedValueOnce(new Response("{}", { status: 403 }));

    expect(sentTo(await open("/login", { role: Role.RESIDENT }))).toBeNull();
    expect(whoAmI).toHaveBeenLastCalledWith(expect.stringContaining("/api/v1/auth/me"), expect.objectContaining({
      headers: expect.objectContaining({ "x-brand-host": "portal.wow.test" }),
    }));
  });

  it("names the client's own app for its links, never ours", async () => {
    const file = "/.well-known/assetlinks.json";
    expect((await open(file)).status).toBe(404);

    answers.byHost["portal.wow.test"] = { androidApp: { certificates: ["AA:BB"], package: "com.softmato.wow" }, brand: WOW, state: "LIVE" };
    const said = await open(file);
    expect(said.headers.get("content-type")).toContain("application/json");
    expect(await said.json()).toEqual([
      { relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: "com.softmato.wow", sha256_cert_fingerprints: ["AA:BB"] } },
    ]);
    expect((await open("/.well-known/apple-app-site-association")).status).toBe(404);
  });

  it("tells the page whose name to wear, and a stranger nothing before it is live", async () => {
    const named = JSON.parse((await open("/login")).cookies.get(CLIENT_BRAND_COOKIE)!.value);
    const unnamed = JSON.parse((await open("/login", { host: "portal.soon.test" })).cookies.get(CLIENT_BRAND_COOKIE)!.value);

    expect(named).toMatchObject({ name: "Wow Residency", shades: { "--t": "#123456" } });
    expect(unnamed).toMatchObject({ logoUrl: null, name: "Hostel portal", shades: null });
  });

  it("off: the same page on our site; unknown: refused", async () => {
    expect((await open("/reset-password?token=a", { host: "portal.off.test" })).headers.get("location")).toBe("https://hostelpalika.com/reset-password?token=a");
    expect((await open("/login", { host: "portal.nobody.test" })).status).toBe(404);
    expect((await open("/api/v1/auth/login", { host: "portal.nobody.test" })).status).toBe(404);
  });

  it("tells Go whose address it was, whatever the visitor says", async () => {
    for (const headers of [{}, { "x-hostelhub-client": "mobile" }] as Record<string, string>[]) {
      const response = await open("/api/v1/auth/arrive", { headers });
      expect(response.headers.get("x-middleware-request-x-brand-host")).toBe("portal.wow.test");
    }
    expect((await open("/api/v1/auth/arrive", { host: "hostelpalika.com" })).headers.get("x-middleware-request-x-brand-host")).toBeNull();
  });

  it("takes no write from another site's page, which a browser sends with the session's cookies", async () => {
    const from = async (origin?: string, more: { host?: string; method?: string; headers?: Record<string, string> } = {}) =>
      (await open("/api/v1/users/temporary-credentials", { method: "POST", ...more, headers: { ...(origin ? { origin } : {}), ...more.headers } })).status;

    for (const origin of ["https://wow.test", "https://portal.wow.test.evil.test", "null"]) expect(await from(origin), origin).toBe(403);
    for (const origin of [undefined, "https://portal.wow.test", "http://portal.wow.test:3000"]) expect(await from(origin), origin).toBe(200);
    expect(await from("https://wow.test", { method: "GET" })).toBe(200);
    // On the standby the host is Vercel's and the header names theirs.
    expect(await from("https://portal.wow.test", { headers: { "x-brand-host": "portal.wow.test" }, host: "web.vercel.app" })).toBe(200);
    // Google's answer lands on ours.
    expect(await from("https://accounts.google.com", { host: "hostelpalika.com" })).toBe(200);
  });

  it("off: whoever is signed in comes back to our site by way of their session", async () => {
    const off = { host: "portal.off.test" };
    const at = async (address: string, role?: Role) => (await open(address, { ...off, role })).headers.get("location");

    expect(await at("/resident/payments?tab=1", Role.RESIDENT)).toBe("https://hostelpalika.com/arrive?from=portal.off.test&next=%2Fresident%2Fpayments%3Ftab%3D1");
    // The phone web app's session is out of the server's sight, so it always asks.
    expect(await at("/app")).toBe("https://hostelpalika.com/arrive?app=1&from=portal.off.test&next=%2Fapp");
    expect(await at("/app/_expo/static/js/web/entry.js")).toBe("https://hostelpalika.com/app/_expo/static/js/web/entry.js");
    // And this is where they are asked.
    const leave = await open("/leave?challenge=x", { ...off, role: Role.RESIDENT });
    expect(leave.headers.get("x-middleware-rewrite")).toContain("/client/leave?challenge=x");
  });

  it("installs as the client's app: their page, manifest and icons", async () => {
    const drawn = async (address: string) => {
      const to = (await open(address)).headers.get("x-middleware-rewrite");
      return to && to.replace("https://portal.wow.test", "");
    };

    for (const screen of ["/app", "/app/resident/bills", "/app/index.html"]) expect(await drawn(screen), screen).toBe("/client/app-shell");
    expect(await drawn("/app/_expo/static/js/web/entry-abc.js")).toBeNull();
    expect(await drawn("/manifest.webmanifest")).toBe("/client/manifest");
    expect(await drawn("/pwa-icon-maskable-512.png")).toBe("/client/brand-icon/512-maskable");

    // Every icon our own manifest names has a client's twin, so none of ours can be installed there.
    const { icons = [], name, short_name, start_url } = await webManifest("iphone", WOW);
    for (const { src } of icons) expect(await drawn(src), src).toContain("/client/brand-icon");
    expect({ name, short_name, start_url }).toEqual({ name: "Wow Residency", short_name: "Wow", start_url: "/app" });
    // Android has the store app or the browser: nothing to install until the app is in the store.
    expect(await webManifest("android", WOW)).toMatchObject({ display: "browser", start_url: "/" });
    expect(await webManifest("android", WOW)).not.toHaveProperty("related_applications");
    expect(await webManifest("android", { ...WOW, androidUrl: "https://play.google.com/store/apps/details?id=com.softmato.wow" }))
      .toMatchObject({ related_applications: [{ id: "com.softmato.wow" }], start_url: "/" });
  });

  it("is known by the header on the standby, where the host is Vercel's", async () => {
    const response = await open("/hostels", { headers: { "x-brand-host": "portal.wow.test" }, host: "web.vercel.app" });

    expect(sentTo(response)).toBe("/login");
  });
});

it("our own address has no client pages in its name", async () => {
  const response = await open("/login", { host: "hostelpalika.com" });

  expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  expect(response.headers.get("x-robots-tag")).toBeNull();
  expect(response.headers.getSetCookie()).toEqual([]);
});
