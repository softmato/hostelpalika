/**
 * Gateway configuration — Block 6 item 6.1 of
 * docs/FINANCE_IMPLEMENTATION_PLAN.md (target §11.8, §6.7).
 *
 * This is the screen where an owner can misdirect their residents' money, so
 * most of what follows is about refusing to switch something on: a personal
 * wallet that would silently cap out mid-month, a live entry with no signing
 * key behind it, an entry with no merchant code. The rest is about the secret —
 * that it is written to `EncryptedSecret` and never travels back out.
 */
import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiPrincipal } from "@/lib/api-auth";
import { Role } from "@/lib/roles";

const hostelId = new Types.ObjectId("64f0f0f0f0f0f0f0f0f0f0a1");

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  confirmPin: vi.fn(),
  describeSecret: vi.fn(),
  hostelFind: vi.fn(),
  notifyChanged: vi.fn(),
  profileFind: vi.fn(),
  profileFindOne: vi.fn(),
  profileUpdateOne: vi.fn(),
  putSecret: vi.fn(),
  readSecret: vi.fn(),
  secretDeleteMany: vi.fn(),
  testLogin: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@/modules/finance/audit-finance", () => ({ auditFinanceAction: mocks.audit }));
vi.mock("@/modules/auth/lock-pin.service", () => ({ confirmWithLockPin: mocks.confirmPin }));
vi.mock("@/modules/finance/finance-notify", () => ({ notifyGatewayChanged: mocks.notifyChanged }));
vi.mock("@/modules/finance/gateway/secret-store", async () => {
  const actual = await vi.importActual<
    typeof import("@/modules/finance/gateway/secret-store")
  >("@/modules/finance/gateway/secret-store");

  return {
    ...actual,
    describeSecret: mocks.describeSecret,
    putSecret: mocks.putSecret,
    readSecret: mocks.readSecret,
  };
});
vi.mock("@/lib/transaction", () => ({ inTransaction: (fn: () => unknown) => fn() }));
vi.mock("@/modules/finance/gateway/fonepay.provider", async () => ({
  ...(await vi.importActual<object>("@/modules/finance/gateway/fonepay.provider")),
  testFonepayLogin: mocks.testLogin,
}));
vi.mock("@hostel/db/models/Hostel", () => ({ HostelModel: { find: mocks.hostelFind } }));
vi.mock("@hostel/db/models/EncryptedSecret", () => ({
  EncryptedSecretModel: { deleteMany: mocks.secretDeleteMany },
}));
vi.mock("@hostel/db/models/HostelPaymentProfile", async () => {
  const actual = await vi.importActual<
    typeof import("@hostel/db/models/HostelPaymentProfile")
  >("@hostel/db/models/HostelPaymentProfile");

  return {
    ...actual,
    HostelPaymentProfileModel: {
      find: mocks.profileFind,
      findOne: mocks.profileFindOne,
      updateOne: mocks.profileUpdateOne,
    },
  };
});

const { deleteGatewayConfig, listGatewayConfigs, saveGatewayConfig } = await import(
  "./gateway-config.service"
);

const principal = {
  hostelIds: [hostelId.toString()],
  role: Role.HOSTEL_ADMIN,
  userId: "64f0f0f0f0f0f0f0f0f0f0b1",
} as ApiPrincipal;

const SECRET = "esewa_live_9f3c1a7e2b8d4056";

function chain<T>(value: T) {
  return { lean: vi.fn().mockResolvedValue(value), select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis() };
}

/** No secret stored, which is where every hostel starts. */
const noSecret = { configured: false, fingerprint: null, rotatedAt: null, updatedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  mocks.profileFindOne.mockReturnValue(chain(null));
  mocks.profileFind.mockReturnValue(chain([]));
  mocks.hostelFind.mockReturnValue(chain([]));
  mocks.profileUpdateOne.mockResolvedValue({ matchedCount: 0, modifiedCount: 0 });
  mocks.describeSecret.mockResolvedValue(noSecret);
  mocks.putSecret.mockResolvedValue({ fingerprint: "abc123def456" });
  mocks.audit.mockResolvedValue(undefined);
});

describe("listing what a hostel could accept", () => {
  it("returns every provider, configured or not", async () => {
    const configs = await listGatewayConfigs(hostelId);

    expect(configs.map((config) => config.provider)).toEqual([
      "ESEWA",
      "FONEPAY",
      "KHALTI",
    ]);
    expect(configs.every((config) => !config.enabled)).toBe(true);
  });

  it("never returns a secret, only that one exists", async () => {
    mocks.describeSecret.mockResolvedValue({
      configured: true,
      fingerprint: "abc123def456",
      rotatedAt: null,
      updatedAt: new Date(),
    });

    const [esewa] = await listGatewayConfigs(hostelId);

    expect(esewa!.secret).toEqual({
      configured: true,
      fingerprint: "abc123def456",
      rotatedAt: null,
    });
    expect(JSON.stringify(esewa)).not.toContain(SECRET);
  });

  it("explains why a personal account cannot be switched on", async () => {
    mocks.profileFindOne.mockReturnValue(
      chain({
        gateways: [
          {
            accountKind: "PERSONAL",
            merchantCode: "9800000000",
            mode: "LIVE",
            provider: "FONEPAY",
          },
        ],
      }),
    );

    const fonepay = (await listGatewayConfigs(hostelId)).find(
      (config) => config.provider === "FONEPAY",
    );

    expect(fonepay!.blockedReason).toContain("5,000");
    expect(fonepay!.blockedReason).toContain("bank account");
    expect(fonepay!.payable).toBe(false);
  });

  it("asks for the merchant code when that is what is missing", async () => {
    mocks.profileFindOne.mockReturnValue(
      chain({ gateways: [{ mode: "LIVE", provider: "ESEWA" }] }),
    );

    const esewa = (await listGatewayConfigs(hostelId)).find(
      (config) => config.provider === "ESEWA",
    );

    expect(esewa!.blockedReason).toMatch(/product code/i);
  });

  it("has nothing to complain about once an entry is complete", async () => {
    mocks.profileFindOne.mockReturnValue(
      chain({
        gateways: [{ merchantCode: "EPAYTEST", mode: "SANDBOX", provider: "ESEWA" }],
      }),
    );

    const esewa = (await listGatewayConfigs(hostelId)).find(
      (config) => config.provider === "ESEWA",
    );

    expect(esewa!.blockedReason).toBeNull();
  });
});

describe("saving a provider", () => {
  const base = {
    accountKind: "MERCHANT" as const,
    merchantCode: "EPAYTEST",
    mode: "SANDBOX" as const,
    pin: "1234",
    provider: "ESEWA" as const,
  };

  it("stores the secret through the secret store, never on the profile", async () => {
    await saveGatewayConfig(hostelId, { ...base, secret: SECRET }, principal);

    expect(mocks.putSecret).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "ESEWA", purpose: "GATEWAY_SECRET" }),
    );
    expect(JSON.stringify(mocks.profileUpdateOne.mock.calls)).not.toContain(SECRET);
  });

  /**
   * A crash between the two writes must leave a stored key with no enabled
   * entry — inert — rather than an entry marked live with no key behind it,
   * whose resident-facing failure is a checkout that dies after the resident has
   * committed to paying.
   */
  it("writes the secret before the entry", async () => {
    await saveGatewayConfig(
      hostelId,
      { ...base, enabled: true, secret: SECRET },
      principal,
    );

    expect(mocks.putSecret.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.profileUpdateOne.mock.invocationCallOrder[0]!,
    );
  });

  it("leaves a stored key alone when the form sends no secret", async () => {
    await saveGatewayConfig(hostelId, base, principal);

    expect(mocks.putSecret).not.toHaveBeenCalled();
  });

  it("records the change without recording the value", async () => {
    await saveGatewayConfig(hostelId, { ...base, secret: SECRET }, principal);

    const entry = mocks.audit.mock.calls[0]![1];

    expect(entry.action).toBe("GATEWAY_CONFIG_UPDATED");
    expect(entry.reason).toContain("ESEWA");
    expect(JSON.stringify(entry)).not.toContain(SECRET);
  });

  it("refuses to enable a personal wallet, with the reason", async () => {
    await expect(
      saveGatewayConfig(
        hostelId,
        { ...base, accountKind: "PERSONAL", enabled: true, provider: "FONEPAY" },
        principal,
      ),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_NOT_ELIGIBLE" });
  });

  it("stores a personal wallet it will not enable", async () => {
    // The owner should be able to record what they have; what is refused is
    // sending residents to it.
    await saveGatewayConfig(
      hostelId,
      { ...base, accountKind: "PERSONAL", provider: "FONEPAY" },
      principal,
    );

    expect(mocks.profileUpdateOne).toHaveBeenCalled();
  });

  it("refuses to enable an entry with no merchant code", async () => {
    await expect(
      saveGatewayConfig(
        hostelId,
        { ...base, enabled: true, merchantCode: "" },
        principal,
      ),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_NOT_CONFIGURED" });
  });

  it("enables Khalti without one, because Khalti has no merchant code", async () => {
    await saveGatewayConfig(
      hostelId,
      { accountKind: "MERCHANT", enabled: true, mode: "SANDBOX", provider: "KHALTI" },
      principal,
    );

    expect(mocks.profileUpdateOne).toHaveBeenCalled();
  });

  /**
   * The failure this prevents is the worst one available on this screen: an
   * entry marked live, taking real residents' money, signed with nothing.
   */
  it("refuses to go live without a signing key", async () => {
    await expect(
      saveGatewayConfig(
        hostelId,
        { ...base, enabled: true, mode: "LIVE" },
        principal,
      ),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_NOT_CONFIGURED" });
  });

  it("goes live once the key is stored", async () => {
    mocks.describeSecret.mockResolvedValue({ ...noSecret, configured: true });

    await saveGatewayConfig(
      hostelId,
      { ...base, enabled: true, mode: "LIVE", secret: SECRET },
      principal,
    );

    expect(mocks.profileUpdateOne).toHaveBeenCalled();
  });

  it("does not need a key to run in sandbox, where the key is ours", async () => {
    await saveGatewayConfig(hostelId, { ...base, enabled: true }, principal);

    expect(mocks.profileUpdateOne).toHaveBeenCalled();
  });

  it("keeps the original enable date when an enabled entry is edited", async () => {
    const enabledAt = new Date("2026-08-01T00:00:00.000Z");

    mocks.profileFindOne.mockReturnValue(
      chain({
        gateways: [{ enabledAt, merchantCode: "EPAYTEST", provider: "ESEWA" }],
      }),
    );
    mocks.profileUpdateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });

    await saveGatewayConfig(hostelId, { ...base, enabled: true }, principal);

    expect(mocks.profileUpdateOne.mock.calls[0]![1].$set).toMatchObject({
      "gateways.$.enabledAt": enabledAt,
    });
  });

  it("disables by clearing the date, which is the documented rollback", async () => {
    mocks.profileUpdateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });

    await saveGatewayConfig(hostelId, { ...base, enabled: false }, principal);

    expect(mocks.profileUpdateOne.mock.calls[0]![1].$set).toMatchObject({
      "gateways.$.enabledAt": null,
    });
  });

  it("updates the matching entry in place rather than appending a second", async () => {
    mocks.profileUpdateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });

    await saveGatewayConfig(hostelId, base, principal);

    // FIN-10: matched on the slot itself, positional $, no arrayFilters.
    expect(mocks.profileUpdateOne).toHaveBeenCalledTimes(1);
    expect(mocks.profileUpdateOne.mock.calls[0]![0]).toMatchObject({ "gateways.provider": "ESEWA" });
  });

  it("appends only when no entry for that provider exists", async () => {
    await saveGatewayConfig(hostelId, base, principal);

    // The push is guarded, so a concurrent save cannot produce two entries.
    expect(mocks.profileUpdateOne.mock.calls[1]![0]).toMatchObject({
      "gateways.provider": { $ne: "ESEWA" },
    });
  });
});

describe("removing a provider", () => {
  it("deletes the stored keys along with the entry", async () => {
    // A key left behind is a credential nobody is watching and nobody meant to
    // keep.
    await deleteGatewayConfig(hostelId, "ESEWA", principal);

    expect(mocks.profileUpdateOne.mock.calls[0]![1]).toEqual({
      $pull: { gateways: { provider: "ESEWA" } },
    });
    expect(mocks.secretDeleteMany).toHaveBeenCalledWith({
      hostelId,
      provider: "ESEWA",
    });
  });

  it("leaves the other providers' keys alone", async () => {
    await deleteGatewayConfig(hostelId, "ESEWA", principal);

    expect(mocks.secretDeleteMany.mock.calls[0]![0]).not.toHaveProperty("purpose");
    expect(mocks.secretDeleteMany).toHaveBeenCalledTimes(1);
  });

  it("records the removal", async () => {
    await deleteGatewayConfig(hostelId, "ESEWA", principal);

    expect(mocks.audit.mock.calls[0]![1].action).toBe("GATEWAY_CONFIG_REMOVED");
  });
});

describe("changing where payments go", () => {
  const base = {
    accountKind: "MERCHANT" as const,
    merchantCode: "EPAYTEST",
    mode: "SANDBOX" as const,
    provider: "ESEWA" as const,
  };

  it("refuses a new key without the PIN and writes nothing", async () => {
    await expect(saveGatewayConfig(hostelId, { ...base, secret: SECRET }, principal)).rejects.toMatchObject({
      errorCode: "LOCK_PIN_REQUIRED",
    });
    expect(mocks.putSecret).not.toHaveBeenCalled();
    expect(mocks.profileUpdateOne).not.toHaveBeenCalled();
  });

  it("checks the PIN before anything is written", async () => {
    mocks.confirmPin.mockRejectedValueOnce(new Error("That PIN is not right."));

    await expect(
      saveGatewayConfig(hostelId, { ...base, pin: "0000", secret: SECRET }, principal),
    ).rejects.toThrow("PIN");
    expect(mocks.putSecret).not.toHaveBeenCalled();
  });

  it("refuses temporary access outright", async () => {
    await expect(
      saveGatewayConfig(hostelId, { ...base, pin: "1234", secret: SECRET }, {
        ...principal,
        temporaryCredentialId: "64f0f0f0f0f0f0f0f0f0f0d1",
      }),
    ).rejects.toMatchObject({ errorCode: "TEMPORARY_ACCESS_FORBIDDEN" });
    expect(mocks.confirmPin).not.toHaveBeenCalled();
  });

  it("needs no PIN to switch an existing entry on or off", async () => {
    mocks.profileFindOne.mockReturnValue(
      chain({ gateways: [{ merchantCode: "EPAYTEST", mode: "SANDBOX", provider: "ESEWA" }] }),
    );

    await saveGatewayConfig(hostelId, { ...base, enabled: false }, principal);

    expect(mocks.confirmPin).not.toHaveBeenCalled();
    expect(mocks.notifyChanged).not.toHaveBeenCalled();
  });

  it("alerts the hostel's admins after a change", async () => {
    await saveGatewayConfig(hostelId, { ...base, pin: "1234", secret: SECRET }, principal);

    expect(mocks.confirmPin).toHaveBeenCalledWith(principal.userId, "1234");
    expect(mocks.notifyChanged).toHaveBeenCalledWith({
      actorUserId: principal.userId,
      hostelId,
      provider: "ESEWA",
    });
  });
});

describe("Fonepay setup", () => {
  const fonepay = {
    accountKind: "MERCHANT" as const,
    merchantCode: "2222040021755313",
    mode: "LIVE" as const,
    pin: "1234",
    provider: "FONEPAY" as const,
  };

  it("generates the key on the server and keeps only the public half in the clear", async () => {
    await saveGatewayConfig(hostelId, { ...fonepay, generateKey: true }, principal);

    const stored = mocks.putSecret.mock.calls.find((call) => call[0].purpose === "GATEWAY_SECRET")![0];
    const pushed = mocks.profileUpdateOne.mock.calls[1]![1].$push.gateways;

    expect(stored.plaintext).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(pushed.publicKey).toMatch(/^MIIBIjAN/);
    expect(pushed.publicKey).not.toBe(stored.plaintext);
  });

  it("seals the username and password each under their own purpose", async () => {
    await saveGatewayConfig(hostelId, { ...fonepay, password: "pa55", username: "merchant" }, principal);

    expect(mocks.putSecret.mock.calls.map((call) => [call[0].purpose, call[0].plaintext])).toEqual([
      ["GATEWAY_USERNAME", "merchant"],
      ["GATEWAY_PASSWORD", "pa55"],
    ]);
  });

  it("refuses a key that cannot sign, before asking for the PIN", async () => {
    await expect(
      saveGatewayConfig(hostelId, { ...fonepay, secret: "-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----" }, principal),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_KEY_INVALID" });
    expect(mocks.confirmPin).not.toHaveBeenCalled();
    expect(mocks.putSecret).not.toHaveBeenCalled();
  });

  it("stores the bank's secret key as it came, with no public half", async () => {
    await saveGatewayConfig(hostelId, { ...fonepay, secretKey: "s3cret" }, principal);

    expect(mocks.putSecret.mock.calls.map((call) => [call[0].purpose, call[0].plaintext])).toEqual([
      ["GATEWAY_SECRET", "s3cret"],
    ]);
    expect(mocks.profileUpdateOne.mock.calls[1]![1].$push.gateways.publicKey).toBeNull();
    expect(mocks.secretDeleteMany).not.toHaveBeenCalled();
  });

  it("drops the other product's login and number when the key changes product", async () => {
    mocks.describeSecret.mockResolvedValue({ ...noSecret, configured: true });
    mocks.profileUpdateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
    const stored = (publicKey: string | null) =>
      mocks.profileFindOne.mockReturnValue(
        chain({ gateways: [{ merchantCode: "MERCH1", mode: "LIVE", provider: "FONEPAY", publicKey }] }),
      );
    const deleted = () => mocks.secretDeleteMany.mock.calls.map((call) => call[0].purpose.$in);
    const login = { ...fonepay, merchantCode: undefined };

    // The same product again keeps them.
    stored("MIIBIjAN");
    await saveGatewayConfig(hostelId, { ...login, generateKey: true }, principal);
    expect(deleted()).toEqual([]);

    stored(null);
    await saveGatewayConfig(hostelId, { ...login, generateKey: true }, principal);
    expect(deleted()).toEqual([["GATEWAY_USERNAME", "GATEWAY_PASSWORD"]]);
    expect(JSON.stringify(mocks.profileUpdateOne.mock.calls.at(-1))).not.toContain("MERCH1");

    // What came with the new key stays.
    stored("MIIBIjAN");
    await saveGatewayConfig(
      hostelId,
      { ...fonepay, password: "pa55", secretKey: "s3cret", username: "merchant" },
      principal,
    );
    expect(deleted().at(-1)).toEqual([]);
  });

  it("will not go live without the login", async () => {
    mocks.describeSecret.mockImplementation(async (_hostel: unknown, _provider: unknown, purpose: string) =>
      purpose === "GATEWAY_SECRET" ? { ...noSecret, configured: true } : noSecret,
    );
    mocks.profileFindOne.mockReturnValue(
      chain({ gateways: [{ merchantCode: "2222040021755313", mode: "LIVE", provider: "FONEPAY" }] }),
    );

    await expect(
      saveGatewayConfig(hostelId, { ...fonepay, enabled: true, pin: undefined, merchantCode: undefined }, principal),
    ).rejects.toThrow("Fonepay username");
  });
});

describe("one Fonepay for several branches", () => {
  const main = new Types.ObjectId("64f0f0f0f0f0f0f0f0f0f0c1");
  const owner = { ...principal, allHostelIds: [hostelId.toString(), main.toString()] } as ApiPrincipal;
  const live = { enabledAt: new Date(), merchantCode: "T1", mode: "LIVE", provider: "FONEPAY", publicKey: "PUB" };
  const input = { accountKind: "MERCHANT" as const, mode: "SANDBOX" as const, provider: "FONEPAY" as const };
  const stored: Record<string, unknown> = {};

  beforeEach(() => {
    for (const key of Object.keys(stored)) delete stored[key];
    stored[main.toString()] = live;
    mocks.profileFindOne.mockImplementation(({ hostelId: id }: { hostelId: unknown }) =>
      chain(stored[String(id)] ? { gateways: [stored[String(id)]] } : null),
    );
    mocks.readSecret.mockImplementation(async (id: unknown, _provider: unknown, purpose: string) =>
      String(id) === main.toString() ? `main ${purpose}` : null,
    );
  });

  it("copies the terminal, key and login after Fonepay accepts them", async () => {
    await saveGatewayConfig(hostelId, { ...input, pin: "1234", useFrom: main.toString() }, owner);

    expect(mocks.testLogin).toHaveBeenCalledWith(expect.objectContaining({ merchantCode: "T1" }));
    expect(mocks.putSecret.mock.calls.map(([call]) => [String(call.hostelId), call.purpose, call.plaintext])).toEqual(
      ["GATEWAY_SECRET", "GATEWAY_USERNAME", "GATEWAY_PASSWORD"].map((purpose) => [
        hostelId.toString(),
        purpose,
        `main ${purpose}`,
      ]),
    );
    expect(mocks.profileUpdateOne.mock.calls[0]![1].$set).toMatchObject({
      "gateways.$.merchantCode": "T1",
      "gateways.$.sharedFrom": main,
    });
    expect(mocks.notifyChanged).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when Fonepay refuses the login", async () => {
    mocks.testLogin.mockRejectedValueOnce(new Error("refused"));

    await expect(
      saveGatewayConfig(hostelId, { ...input, pin: "1234", useFrom: main.toString() }, owner),
    ).rejects.toThrow("refused");
    expect(mocks.putSecret).not.toHaveBeenCalled();
  });

  it("needs the PIN, and a hostel the owner runs", async () => {
    await expect(saveGatewayConfig(hostelId, { ...input, useFrom: main.toString() }, owner)).rejects.toMatchObject({
      errorCode: "LOCK_PIN_REQUIRED",
    });
    await expect(
      saveGatewayConfig(hostelId, { ...input, pin: "1234", useFrom: main.toString() }, principal),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_NOT_CONFIGURED" });
    await expect(
      saveGatewayConfig(hostelId, { ...input, pin: "1234", useFrom: main.toString() }, { ...owner, role: Role.WARDEN }),
    ).rejects.toMatchObject({ errorCode: "GATEWAY_NOT_CONFIGURED" });
    expect(mocks.putSecret).not.toHaveBeenCalled();
  });

  // MV-15: the change is copied on, so rights on the source alone are not enough.
  it("is changed or removed at the source only by someone who runs every branch using it", async () => {
    stored[hostelId.toString()] = { ...live, sharedFrom: main };
    mocks.profileFind.mockReturnValue(chain([{ gateways: [stored[hostelId.toString()]], hostelId }]));
    mocks.hostelFind.mockReturnValue(chain([{ _id: hostelId, name: "Koteshwor" }]));

    const warden = { ...owner, hostelIds: [main.toString()], role: Role.WARDEN };
    const change = { ...input, enabled: false, merchantCode: "MINE", mode: "LIVE" as const, pin: "1234" };

    await expect(saveGatewayConfig(main, change, warden)).rejects.toMatchObject({ errorCode: "GATEWAY_SHARED" });
    await expect(deleteGatewayConfig(main, "FONEPAY", warden)).rejects.toMatchObject({ errorCode: "GATEWAY_SHARED" });
    expect(mocks.profileUpdateOne).not.toHaveBeenCalled();
    expect(mocks.putSecret).not.toHaveBeenCalled();
  });

  it("is edited only at the source, which carries a switch-off along", async () => {
    stored[hostelId.toString()] = { ...live, sharedFrom: main };
    await expect(saveGatewayConfig(hostelId, { ...input, enabled: false }, owner)).rejects.toMatchObject({
      errorCode: "GATEWAY_SHARED",
    });

    mocks.profileFind.mockReturnValue(chain([{ gateways: [stored[hostelId.toString()]], hostelId }]));
    mocks.profileUpdateOne.mockImplementation(async ({ hostelId: id }: { hostelId: unknown }, update: { $set: Record<string, unknown> }) => {
      const row = stored[String(id)] as Record<string, unknown>;
      stored[String(id)] = { ...row, enabledAt: update.$set["gateways.$.enabledAt"] };
      return { matchedCount: 1 };
    });
    await saveGatewayConfig(main, { ...input, enabled: false, mode: "LIVE" }, owner);

    expect(stored[hostelId.toString()]).toMatchObject({ enabledAt: null });
  });
});
