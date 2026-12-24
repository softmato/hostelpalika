import { expect, it, vi } from "vitest";

const findOne = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@/modules/billing/subscription.service", () => ({ SubscriptionError: class extends Error {} }));
vi.mock("@/modules/native-brand/native-brand.service", () => ({
  hostelsHere: async ([id]: string[]) => {
    if (id !== "64b7f0000000000000000001") throw new Error("This account is not with Wow.");
  },
}));
vi.mock("@hostel/db/models/Hostel", () => ({ HostelModel: { findOne } }));
vi.mock("@hostel/db/models/User", () => ({ UserModel: {} }));

import { resolveOwnedHostel } from "./subscription-access";

it("opens at a client's address only that client's hostels, though the owner has more", async () => {
  findOne.mockReturnValue({ select: () => ({ lean: async () => null }) });

  await expect(resolveOwnedHostel("64b7f0000000000000000002", "owner")).rejects.toThrow("not with Wow");
  expect(findOne).not.toHaveBeenCalled();
  await expect(resolveOwnedHostel("64b7f0000000000000000001", "owner")).rejects.toThrow("Hostel not found");
});
