import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// Next fails a stored page that makes an uncached `fetch` while it renders.
it("reads from the standby while Go is down, and never probes through Next's fetch", async () => {
  let probes = 0;
  const go = createServer((_request, response) => {
    probes += 1;
    response.writeHead(503).end();
  });
  await new Promise<void>((resolve) => go.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(go.address() as AddressInfo).port}`;
  const seen: RequestInit[] = [];
  vi.stubEnv("API_URL", base);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    seen.push(init);
    if (url.startsWith(base)) throw new TypeError("fetch failed");
    return Response.json({ data: "from the standby" });
  });
  const { serverApi } = await import("./server-api");

  expect(await serverApi("/api/v1/public/hostels")).toBe("from the standby");
  await vi.waitFor(() => expect(probes).toBe(1));
  expect(await serverApi("/api/v1/public/hostels")).toBe("from the standby");
  expect(seen.some((init) => init.cache === "no-store")).toBe(false);

  go.close();
});
