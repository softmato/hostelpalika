import { describe, expect, it } from "vitest";

import { isOurHost, OUR_HOST_PATTERN } from "@hostel/shared/brand/our-hosts";

import { config } from "@/proxy";

describe("whose address is this", () => {
  it.each([
    "hostelpalika.com", "www.hostelpalika.com", "HOSTELPALIKA.com:443", "next.hostelpalika.com", "api.hostelpalika.com",
    "hostelpalika.softmato.com", "web-abc-softmato.vercel.app", "localhost:3000", "127.0.0.1:3100", "192.168.1.5:8081", "[::1]:3000", "web", "",
  ])("ours: %s", (host) => expect(isOurHost(host)).toBe(true));

  it.each(["demo-residency.hostelpalika.com", "portal.wowresidency.com", "wow.localhost:3000", "hostelpalika.com.evil.test", "nothostelpalika.com", "hostelpalika.co"])(
    "a client's: %s",
    (host) => expect(isOurHost(host)).toBe(false),
  );

  // Next reads the matcher as a literal, so it cannot import the pattern.
  it("the proxy's matcher asks the same question", () => {
    const hosts = config.matcher.flatMap((entry) =>
      typeof entry === "string" ? [] : (entry.missing ?? []).flatMap((one) => ("value" in one && one.type === "host" ? [one.value] : [])),
    );

    expect(hosts).toEqual([OUR_HOST_PATTERN]);
  });
});
