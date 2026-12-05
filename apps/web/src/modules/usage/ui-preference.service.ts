import { Types } from "mongoose";

import { type SidebarStyle, UiPreferenceModel } from "@hostel/db/models/UiPreference";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import type { SidebarUsage, UiPreference } from "@/lib/usage/usage.types";

import type { UiPreferenceUpdate } from "./usage.validation";

type Stored = {
  sidebarIntroSeenAt?: Date;
  sidebarStyle?: SidebarStyle;
};

function present(row: Stored | null): UiPreference {
  return { sidebarIntroSeen: Boolean(row?.sidebarIntroSeenAt), sidebarStyle: row?.sidebarStyle ?? "compact" };
}

export async function getUiPreference(userId: string) {
  await connectToDatabase();

  return present(await UiPreferenceModel.findById(userId).lean<Stored>());
}

export async function updateUiPreference(principal: ApiPrincipal, input: UiPreferenceUpdate) {
  await connectToDatabase();

  const _id = new Types.ObjectId(principal.userId);
  const before = await UiPreferenceModel.findById(_id).lean<Stored>();
  const set: Record<string, unknown> = { role: principal.role };
  const switched = Boolean(input.sidebarStyle) && input.sidebarStyle !== present(before).sidebarStyle;

  if (input.sidebarStyle) set.sidebarStyle = input.sidebarStyle;
  if (input.sidebarIntroSeen && !before?.sidebarIntroSeenAt) set.sidebarIntroSeenAt = new Date();

  const after = await UiPreferenceModel.findByIdAndUpdate(
    _id,
    { $set: set, ...(switched ? { $inc: { sidebarSwitches: 1 } } : {}) },
    { returnDocument: "after", upsert: true },
  ).lean<Stored>();

  return present(after);
}

/** Superadmin → Analytics: who is on which sidebar, and how much each one is used. */
export async function getSidebarUsage(): Promise<SidebarUsage> {
  await connectToDatabase();

  const sum = (field: string) => ({ $sum: `$${field}` });
  const [row] = await UiPreferenceModel.aggregate<Record<string, number>>([
    {
      $group: {
        _id: null,
        accounts: { $sum: 1 },
        compactMs: sum("sidebarUsage.compact.durationMs"),
        compactViews: sum("sidebarUsage.compact.views"),
        openMs: sum("sidebarUsage.open.durationMs"),
        openUsers: { $sum: { $cond: [{ $eq: ["$sidebarStyle", "open"] }, 1, 0] } },
        openViews: sum("sidebarUsage.open.views"),
        switches: sum("sidebarSwitches"),
      },
    },
  ]);
  const openUsers = row?.openUsers ?? 0;

  return {
    accounts: row?.accounts ?? 0,
    styles: [
      { durationMs: row?.compactMs ?? 0, style: "compact", users: (row?.accounts ?? 0) - openUsers, views: row?.compactViews ?? 0 },
      { durationMs: row?.openMs ?? 0, style: "open", users: openUsers, views: row?.openViews ?? 0 },
    ],
    switches: row?.switches ?? 0,
  };
}
