import { describe, expect, it } from "vitest";

import { fetchPublicPage, publicAddress } from "./safe-fetch";

describe("publicAddress", () => {
  it("lets public addresses through and stops private ones (same table as Go safefetch)", () => {
    for (const ok of ["8.8.8.8", "2606:4700::1111"]) expect(publicAddress(ok)).toBe(true);
    for (const bad of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "::ffff:127.0.0.1", "fd00::1", "nope"]) {
      expect(publicAddress(bad)).toBe(false);
    }
  });

  it("refuses a literal private address and a non-http scheme without connecting", async () => {
    await expect(fetchPublicPage("http://127.0.0.1/admin")).rejects.toThrow("BLOCKED_ADDRESS");
    await expect(fetchPublicPage("http://[::1]/")).rejects.toThrow("BLOCKED_ADDRESS");
    await expect(fetchPublicPage("ftp://example.com/")).rejects.toThrow("BAD_SCHEME");
  });
});
