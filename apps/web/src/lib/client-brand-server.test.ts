import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const asked = vi.hoisted(() => [] as Record<string, string>[]);
vi.mock("@/lib/server-api", () => ({
  serverBreaker: () => ({
    fetch: async (_path: string, init: { headers: Record<string, string> }) => {
      asked.push(init.headers);

      return Response.json({ data: { brand: init.headers.cookie ? { name: "Wow" } : null, state: "PREVIEW" } });
    },
  }),
}));

import { brandAt } from "@/lib/client-brand-server";

// A session made on a client's own domain is refused without it, and a tester sees no brand.
it("in Preview asks for the reader, and says which address their session is from", async () => {
  expect((await brandAt("portal.wow.test"))?.brand).toBeNull();
  expect((await brandAt("portal.wow.test", "session=1"))?.brand?.name).toBe("Wow");
  expect(asked).toEqual([
    { accept: "application/json" },
    { accept: "application/json", cookie: "session=1", "x-brand-host": "portal.wow.test" },
  ]);
});
