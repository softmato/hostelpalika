import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ client: false, findOneAndUpdate: vi.fn(), updateMany: vi.fn() }));

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("@/modules/native-brand/native-brand.service", () => ({ nativeBrandHere: async () => (mocks.client ? {} : null) }));
vi.mock("@hostel/db/models/Notification", () => ({
  NotificationModel: { findOneAndUpdate: mocks.findOneAndUpdate, updateMany: mocks.updateMany },
}));
vi.mock("@hostel/db/models/DeviceToken", () => ({ DeviceTokenModel: {} }));

import type { ApiPrincipal } from "@/lib/api-auth";
import { markAllNotificationsRead, markNotificationRead } from "@/modules/notifications/notification.service";

const id = (n: number) => new Types.ObjectId(`64b00000000000000000000${n}`);
const main = id(1), branch = id(2);
const owner = { allHostelIds: [main.toString(), branch.toString()], hostelIds: [main.toString()], userId: id(9).toString() } as ApiPrincipal;
const resident = { hostelIds: [main.toString()], userId: id(8).toString() } as ApiPrincipal;
const only = (...hostels: Types.ObjectId[]) => [{ hostelId: { $in: hostels } }, { hostelId: null }];

describe("whose notifications a request opens", () => {
  beforeEach(() => {
    mocks.updateMany.mockReset().mockResolvedValue({ modifiedCount: 0 });
    mocks.findOneAndUpdate.mockReset().mockReturnValue({ lean: async () => null });
  });

  const cleared = async (principal: ApiPrincipal, overall: boolean) => {
    await markAllNotificationsRead(principal, overall);

    return mocks.updateMany.mock.lastCall![0].$or;
  };

  it("on ours, the open branch's, and all of them in Overall", async () => {
    mocks.client = false;
    expect(await cleared(owner, false)).toEqual(only(main));
    expect(await cleared(owner, true)).toBeUndefined();
    expect(await cleared(resident, false)).toBeUndefined();
  });

  it("on a client's address, never past that client's hostels", async () => {
    mocks.client = true;
    expect(await cleared(owner, false)).toEqual(only(main));
    expect(await cleared(owner, true)).toEqual(only(main, branch));
    expect(await cleared(resident, false)).toEqual(only(main));

    await expect(markNotificationRead(id(7).toString(), owner)).rejects.toMatchObject({ status: 404 });
    expect(mocks.findOneAndUpdate.mock.lastCall![0].$or).toEqual(only(main, branch));
  });
});
