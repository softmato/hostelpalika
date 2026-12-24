import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Role } from "@/lib/roles";
import { getResidentById } from "@/modules/residents/resident.service";
import { EmailPreferenceModel } from "@hostel/db/models/EmailPreference";
import { ResidentModel } from "@hostel/db/models/Resident";
import { ResidentDocumentModel } from "@hostel/db/models/ResidentDocument";
import { SessionModel } from "@hostel/db/models/Session";
import { UserModel } from "@hostel/db/models/User";
import { UserResidentProfileModel } from "@hostel/db/models/UserResidentProfile";

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));

const hostelId = new Types.ObjectId();
const userId = new Types.ObjectId();
const principal = { hostelIds: [hostelId.toString()], role: Role.HOSTEL_ADMIN, sessionId: "s", userId: new Types.ObjectId().toString() };
const query = (value: unknown) => {
  const chain = { lean: async () => value, select: () => chain, sort: () => chain };

  return chain as never;
};

/** The resident as the hostel reads them, when only `dead@x.test` bounces. */
async function read(email: string, login?: string) {
  const _id = new Types.ObjectId();
  const row = { _id, email, firstName: "Asha", hostelId, lastName: "Rai", monthlyFee: 6000, moveInDate: new Date(), phone: "98", roomType: "Two", status: "ACTIVE" };
  vi.spyOn(ResidentModel, "findOne").mockReturnValue(query({ ...row, ...(login ? { userId } : {}) }));
  vi.spyOn(UserModel, "find").mockReturnValue(query([{ _id: userId, email: login }]));

  return (await getResidentById(_id.toString(), {}, principal)).resident;
}

beforeEach(() => {
  vi.spyOn(SessionModel, "distinct").mockResolvedValue([] as never);
  vi.spyOn(UserResidentProfileModel, "find").mockReturnValue(query([]));
  vi.spyOn(UserResidentProfileModel, "findOne").mockReturnValue(query(null));
  vi.spyOn(ResidentDocumentModel, "find").mockReturnValue(query([]));
  vi.spyOn(EmailPreferenceModel, "find").mockImplementation(((filter: { email: { $in: string[] } }) =>
    query(filter.email.$in.filter((one) => one === "dead@x.test").map((email) => ({ email })))) as never);
});

// Go: hostelresidents `Get`.
describe("an email that does not work, on the resident the hostel opens", () => {
  it.each([
    ["dead@x.test", undefined, true],
    ["dead@x.test", "fine@x.test", true],
    ["", "dead@x.test", true],
    ["fine@x.test", "dead@x.test", false],
    ["fine@x.test", undefined, false],
    ["", undefined, false],
  ])("their own %o, login %o: %s", async (email, login, want) => {
    const resident = await read(email, login);

    // Left out, not false, when it is fine; last when it is there, as Go answers.
    expect(Object.keys(resident).at(-1)).toBe(want ? "emailNotWorking" : "account");
  });

  it("is not said when the list cannot be read", async () => {
    vi.spyOn(EmailPreferenceModel, "find").mockImplementation(() => {
      throw new Error("down");
    });

    expect(await read("dead@x.test")).not.toHaveProperty("emailNotWorking");
  });
});
