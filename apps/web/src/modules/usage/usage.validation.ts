import { z } from "zod";

import { SIDEBAR_STYLES } from "@hostel/db/models/UiPreference";
import { USAGE_CLIENTS, USAGE_EVENT_KINDS } from "@hostel/db/models/UsageEvent";

/** Six hours: a screen left open overnight is not six hours of reading. */
export const MAX_SCREEN_MS = 6 * 60 * 60 * 1000;

const usageEventSchema = z.object({
  at: z.coerce.date(),
  durationMs: z.number().int().min(0).max(MAX_SCREEN_MS).optional(),
  feature: z.string().trim().max(200).optional(),
  kind: z.enum(USAGE_EVENT_KINDS),
  screen: z.string().trim().max(200).optional(),
  /** Which web sidebar a screen was read under, where the portal offers a choice. */
  sidebar: z.enum(SIDEBAR_STYLES).optional(),
});

export type UsageEventInput = z.infer<typeof usageEventSchema>;

export const usageBatchSchema = z.object({
  client: z.enum(USAGE_CLIENTS),
  events: z.array(usageEventSchema).min(1).max(200),
});

export const uiPreferenceUpdateSchema = z.object({
  sidebarIntroSeen: z.literal(true).optional(),
  sidebarStyle: z.enum(SIDEBAR_STYLES).optional(),
});

export type UiPreferenceUpdate = z.infer<typeof uiPreferenceUpdateSchema>;

export const usageAnalyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  userId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, "Invalid object id.")
    .optional(),
});
