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
