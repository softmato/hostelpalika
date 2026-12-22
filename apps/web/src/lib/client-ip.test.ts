import { afterEach, expect, it, vi } from "vitest";

import { clientIp } from "./client-ip";

const from = (headers: Record<string, string>) => clientIp({ headers: new Headers(headers) });

afterEach(() => vi.unstubAllEnvs());

it("believes x-visitor-ip only beside our key", () => {
  const sent = { "x-forwarded-for": "10.0.0.1, 10.0.0.2", "x-visitor-ip": "9.9.9.9" };
  expect(from({ ...sent, "x-standby-key": "" })).toBe("10.0.0.1"); // no key set here

  vi.stubEnv("STANDBY_KEY", "k3");
  expect(from(sent)).toBe("10.0.0.1");
  expect(from({ ...sent, "x-standby-key": "wrong" })).toBe("10.0.0.1");
  expect(from({ ...sent, "x-standby-key": "k3" })).toBe("9.9.9.9");
  expect(from({})).toBeUndefined();
});
