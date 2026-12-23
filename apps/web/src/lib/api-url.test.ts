import { afterEach, describe, expect, it, vi } from "vitest";

async function load(origin: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_API_URL", origin);
  return import("@/lib/api-url");
}
const html404 = () => new Response("<!DOCTYPE html>", { headers: { "content-type": "text/html" }, status: 404 });

describe("standbyMissUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("resends the standby's HTML 404 to Go", async () => {
    const { standbyMissUrl } = await load("https://api.test");
    expect(standbyMissUrl("/api/v1/platform/system/cron", "/api/v1/platform/system/cron", html404())).toBe(
      "https://api.test/api/v1/platform/system/cron",
    );
  });

  it("leaves Go's own answers and JSON 404s alone", async () => {
    const { standbyMissUrl } = await load("https://api.test");
    expect(standbyMissUrl("/api/v1/x", "https://api.test/api/v1/x", html404())).toBeNull();
    const json = new Response("{}", { headers: { "content-type": "application/json" }, status: 404 });
    expect(standbyMissUrl("/api/v1/x", "/api/v1/x", json)).toBeNull();
  });

  it("has nowhere to resend without a Go origin", async () => {
    const { standbyMissUrl } = await load("");
    expect(standbyMissUrl("/api/v1/x", "/api/v1/x", html404())).toBeNull();
  });
});

describe("requests from a hostel's workspace", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function at(pathname: string) {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { location: { pathname } });
    const api = await load("");
    const sent = async (init?: RequestInit) => {
      await api.apiFetch("/api/v1/auth/me", init);
      return new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers).get("x-hostel-id");
    };
    return { api, sent };
  }

  it("name the hostel, unless the caller already did", async () => {
    const { sent } = await at("/green-view/admin/rooms");
    expect(await sent()).toBe("green-view");
    expect(await sent({ headers: { "x-hostel-id": "branch" } })).toBe("branch");
  });

  it("name nothing outside a workspace", async () => {
    const { api, sent } = await at("/platform/support");
    expect(await sent()).toBeNull();
    expect(api.workspaceImage("/api/v1/hostel-admin/x/photo")).toBe("/api/v1/hostel-admin/x/photo");
  });

  it("put the hostel on a staff-only image and leave the rest alone", async () => {
    const { api } = await at("/green-view/admin/residents");
    expect(api.workspaceImage("/api/v1/hostel-admin/x/photo?v=1")).toBe("/api/v1/hostel-admin/x/photo?v=1&workspace=green-view");
    expect(api.workspaceImage("https://cdn.test/a.jpg")).toBe("https://cdn.test/a.jpg");
  });
});
