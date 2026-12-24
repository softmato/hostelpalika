import { beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ kept: null as unknown, movedTo: null as string | null, reloads: 0, theirs: null as unknown }));

vi.mock("expo-application", () => ({ applicationId: "com.softmato.wow" }));
vi.mock("expo-updates", () => ({ reloadAsync: async () => void (phone.reloads += 1) }));
vi.mock("@/hooks/use-resource", () => ({ useResource: vi.fn() }));
vi.mock("@/lib/client-brand", () => ({
  BUILT_FOR: "portal.wow.test",
  get MOVED_TO() {
    return phone.movedTo;
  },
  keepBrandAnswer: (answer: unknown) => void (phone.kept = answer),
}));
vi.mock("@/lib/api", () => ({
  api: {
    get: async (_path: string, { params }: { params: { host: string } }) => {
      if (!phone.theirs) throw new Error("Network Error");

      return { data: { data: { brand: { ...(phone.theirs as object), asked: params.host }, state: "LIVE" }, success: true } };
    },
  },
}));

import { refreshClientBrand } from "@/lib/branding-api";

const ours = (host: string | null) => vi.stubGlobal("fetch", async () => Response.json({ data: { brand: { host, name: "Wow" }, state: "LIVE" } }));

beforeEach(() => Object.assign(phone, { kept: null, movedTo: null, reloads: 0, theirs: null }));

it("follows its client to a new address once that one works", async () => {
  ours(null); // changed, and the new one does not answer yet
  await refreshClientBrand();
  expect(phone).toMatchObject({ kept: { host: "portal.wow.test" }, reloads: 0 });

  ours("app.wow.test");
  await refreshClientBrand();
  expect(phone).toMatchObject({ kept: { host: "app.wow.test" }, reloads: 1 });

  Object.assign(phone, { movedTo: "app.wow.test", reloads: 0, theirs: { host: null, name: "Wow" } }); // opened there
  await refreshClientBrand();
  expect(phone).toMatchObject({ kept: { brand: { asked: "app.wow.test" }, host: "app.wow.test" }, reloads: 0 });
});

it("follows it also while the brand is off or in Preview", async () => {
  const answer = (state: string, host?: string) => vi.stubGlobal("fetch", async () => Response.json({ data: { brand: null, host, state } }));

  for (const state of ["OFF", "PREVIEW"]) {
    phone.reloads = 0;
    answer(state, "app.wow.test");
    await refreshClientBrand();
    expect(phone).toMatchObject({ kept: { brand: null, host: "app.wow.test", state }, reloads: 1 });
  }

  Object.assign(phone, { movedTo: "app.wow.test", reloads: 0 }); // moved, and that one is gone too
  for (const host of ["app.wow.test", undefined]) {
    answer("OFF", host);
    await refreshClientBrand();
    expect(phone).toMatchObject({ kept: { host: "app.wow.test", state: "ENDED" }, reloads: 0 });
  }
});

it("stays as it was without internet", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Network request failed");
  });
  await refreshClientBrand();
  expect(phone).toMatchObject({ kept: null, reloads: 0 });
});
