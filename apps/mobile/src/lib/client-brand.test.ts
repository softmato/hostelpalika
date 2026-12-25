import { readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const WOW = { androidUrl: null, color: "#7a1f2b", iconUrl: null, iosUrl: null, logoUrl: "https://cdn.test/wow.png", name: "Wow Residency", shortName: "Wow", supportEmail: null, supportPhone: null };

/** What a client's app has. A new screen goes here, or in `OURS_ONLY`. */
const THEIRS = [
  "/(admin)", "/(auth)", "/(cook)", "/(guardian)", "/(resident)", "/access-logins", "/activate", "/attendance", "/checkout", "/complaints",
  "/cook-invite", "/expenses", "/guardian-invite", "/guardians", "/help", "/id-card", "/index", "/invoice", "/join", "/khata", "/khata-asks",
  "/kitchen-stock", "/leaving", "/legal", "/manage", "/manage/announcements", "/manage/applications", "/manage/attendance",
  "/manage/attendance-settings", "/manage/backup", "/manage/billing", "/manage/bookings", "/manage/branch-new", "/manage/branches", "/manage/branding",
  "/manage/check", "/manage/complaints", "/manage/cook", "/manage/existing-residents", "/manage/finance", "/manage/floors", "/manage/food",
  "/manage/form-details", "/manage/form-qr", "/manage/inquiries", "/manage/join-link", "/manage/join-requests", "/manage/kyc", "/manage/leave",
  "/manage/maintenance", "/manage/move-history", "/manage/native-branding", "/manage/night-status-settings", "/manage/notices", "/manage/overall",
  "/manage/push-notices", "/manage/reports", "/manage/resident", "/manage/roll-call", "/manage/rooms", "/manage/scan", "/manage/settings",
  "/manage/statements", "/manage/support-access", "/manage/wardens", "/my-room", "/night-status", "/night-status-history", "/notifications",
  "/offer-program", "/overall", "/profile", "/review", "/settings", "/share-payment", "/sos", "/stock", "/verify-receipt",
];

const app = async (client?: object) => {
  vi.stubGlobal("document", {});
  vi.stubGlobal("clientBrand", client);
  return { ...(await import("@/lib/client-brand")), ...(await import("@/constants/roles")) };
};

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

it("HostelPalika's own app has every screen and its public Home", async () => {
  const { CLIENT, isHere, resolveHome } = await app();

  expect(CLIENT).toBeNull();
  for (const screen of ["/hostels", "/community", "/(store)", "/referrals"]) expect(isHere(screen)).toBe(true);
  expect(resolveHome(null)).toBe("/(browse)");
  expect(resolveHome({ role: "SUPERADMIN" })).toBe("/(platform)");
});

it("a client's app is its five portals and a sign-in, in its name", async () => {
  const { CLIENT_LOGO, isHere, resolveHome } = await app(WOW);

  expect(CLIENT_LOGO).toEqual({ uri: WOW.logoUrl });
  for (const ours of ["/hostels", "/hostel/wow", "/map?route=1&slug=x", "/community", "/community/p1", "/(store)", "/store/order/1", "/referrals", "/ref/HP1", "/manage/referrals", "/manage/platform/users", "/register", "/register-hostel", "/native-branding", "/guide", "/(browse)", "/(platform)", "/(provider)", "/hostel/[slug]/index", "/store"]) {
    expect(isHere(ours), ours).toBe(false);
  }
  for (const theirs of ["/", "/login", "/(resident)/payments", "/invoice/i1/pay", "/manage/bookings", "/manage/settings", "/profile", "/stock", "/review", "/resident", "/legal/privacy"]) {
    expect(isHere(theirs), theirs).toBe(true);
  }
  for (const role of ["SUPERADMIN", "PUBLIC", "CREATOR"] as const) expect(resolveHome({ role }), role).toBe("/(auth)/login");
  expect(resolveHome(null)).toBe("/(auth)/login");
  expect([resolveHome({ role: "COOK" }), resolveHome({ role: "WARDEN" })]).toEqual(["/(cook)", "/(admin)"]);
});

it("every screen is on one side or the other", async () => {
  const { isHere } = await app(WOW);
  const screens = (folder: string) =>
    readdirSync(path.join(process.cwd(), "src/app", folder)).filter((name) => !/^[_+]/.test(name)).map((name) => `/${folder}${name.replace(/\.tsx$/, "")}`);

  expect([...screens(""), ...screens("manage/")].filter(isHere).sort()).toEqual(THEIRS);
});

it("a client's phone app wears the server's last word, and ours once its time is over", async () => {
  const { wear } = await app();

  expect(wear(null).client?.name).toBe("Hostel portal"); // the name it was built with
  expect(wear({ brand: WOW, state: "LIVE" })).toEqual({ client: WOW, over: null });
  expect(wear({ brand: null, state: "PREVIEW" }).client).not.toBeNull();
  for (const state of ["OFF", "ENDED"] as const) expect(wear({ brand: null, state })).toEqual({ client: null, over: state });
});

it("a client's phone app lives where the server last said, not only where it was built for", async () => {
  vi.stubEnv("EXPO_PUBLIC_CLIENT_HOST", "portal.wow.test");
  const { wear } = await app();

  expect(wear({ brand: { ...WOW, host: "portal.wow.test" }, state: "LIVE" }).movedTo).toBeUndefined();
  expect(wear({ brand: { ...WOW, host: "app.wow.test" }, state: "LIVE" }).movedTo).toBe("app.wow.test"); // an older server
  for (const state of ["PREVIEW", "OFF", "ENDED"] as const) expect(wear({ brand: null, host: "app.wow.test", state }).movedTo, state).toBe("app.wow.test");
  vi.unstubAllEnvs();

  vi.doMock("@/lib/client-brand", () => ({ MOVED_TO: "app.wow.test" }));
  expect((await import("@/lib/site-url")).SITE_URL).toBe("https://app.wow.test");
  vi.doUnmock("@/lib/client-brand");
});
