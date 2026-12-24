import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/site", () => ({ siteUrl: () => "https://hostelpalika.com" }));
vi.mock("@/modules/backup/backup.service", () => ({ completeDriveConnect: vi.fn() }));
vi.mock("@/modules/native-brand/native-brand.service", () => ({
  nativeBrandAtHost: async (host: string) => (host === "portal.wow.test" ? { slug: "wow", web: { host } } : null),
}));

import { GET } from "./route";

// The same cases as Go's TestDriveReturn.
it.each([
  [{ f: "app" }, "hostelpalika://manage/backup"],
  [{ f: "app", o: "portal.wow.test" }, "wow://manage/backup"],
  [{ f: "app", o: "evil.test" }, "hostelpalika://manage/backup"],
  [{ f: "web" }, "https://hostelpalika.com/hostel-admin/backup"],
  [{ f: "web", o: "portal.wow.test" }, "https://portal.wow.test/hostel-admin/backup"],
])("%o goes back to %s", async (state, want) => {
  const value = `${Buffer.from(JSON.stringify(state)).toString("base64url")}.x`;
  const response = await GET(new NextRequest(`https://hostelpalika.com/back?state=${value}`));

  expect(response.headers.get("location")).toBe(`${want}?drive=failed`);
});
