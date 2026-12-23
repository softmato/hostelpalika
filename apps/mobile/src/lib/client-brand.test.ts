import { afterEach, beforeEach, expect, it, vi } from "vitest";

const WOW = { androidUrl: null, color: "#7a1f2b", iconUrl: null, iosUrl: null, logoUrl: "https://cdn.test/wow.png", name: "Wow Residency", shortName: "Wow", supportEmail: null, supportPhone: null };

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
  for (const ours of ["/hostels", "/hostel/wow", "/map?route=1&slug=x", "/community", "/community/p1", "/(store)", "/store/order/1", "/referrals", "/ref/HP1", "/manage/referrals", "/manage/platform/users", "/register", "/register-hostel", "/guide"]) {
    expect(isHere(ours), ours).toBe(false);
  }
  for (const theirs of ["/", "/login", "/(resident)/payments", "/invoice/i1/pay", "/manage/bookings", "/manage/settings", "/profile", "/stock", "/review", "/resident", "/legal/privacy"]) {
    expect(isHere(theirs), theirs).toBe(true);
  }
  for (const role of ["SUPERADMIN", "PUBLIC", "CREATOR"] as const) expect(resolveHome({ role }), role).toBe("/(auth)/login");
  expect(resolveHome(null)).toBe("/(auth)/login");
  expect([resolveHome({ role: "COOK" }), resolveHome({ role: "WARDEN" })]).toEqual(["/(cook)", "/(admin)"]);
});
