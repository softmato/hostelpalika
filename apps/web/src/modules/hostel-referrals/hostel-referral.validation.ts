import { z } from "zod";

import { creatorUsernameSchema } from "@/modules/creators/creator-login";
import { passwordSchema } from "@hostel/shared/schemas/auth.schema";

const months = z.coerce.number().int().min(0).max(24);
const days = z.coerce.number().int().min(0).max(365);
/** Capped below 100: a free plan is what offer months are for, and a zero invoice cannot be paid. */
const discount = z.coerce.number().int().min(0).max(90);

export const planBonusSchema = z.object({ days: days.default(0), months: months.default(0) });

/** The hostel-to-hostel program. Partner codes carry their own offer. */
export const hostelReferralSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  /** The hostel that registers with another hostel's code. */
  referee: planBonusSchema.default({ days: 0, months: 1 }),
  /** The hostel whose code it was. */
  referrer: planBonusSchema.default({ days: 0, months: 1 }),
});

export type HostelReferralSettings = z.infer<typeof hostelReferralSettingsSchema>;

const partnerCodeFields = z.object({
  code: z
    .string()
    .trim()
    .max(24)
    .regex(/^[a-zA-Z0-9-]*$/, "Letters and numbers only.")
    .optional(),
  commissionType: z.enum(["AMOUNT", "PERCENT"]),
  commissionValue: z.coerce.number().min(0).max(1_000_000),
  contact: z.string().trim().max(160).optional(),
  discountPercent: discount,
  name: z.string().trim().min(2).max(120),
  note: z.string().trim().max(500).optional(),
  offerDays: days,
  offerMonths: months,
});

const percentCap = (input: { commissionType?: string; commissionValue?: number }) =>
  input.commissionType !== "PERCENT" || (input.commissionValue ?? 0) <= 100;
const percentIssue = { message: "A percent commission is 100 at most.", path: ["commissionValue"] };

/** The creator's login, issued with the coupon or added later. The email is optional. */
const creatorLoginFields = {
  email: z.union([z.string().trim().toLowerCase().email(), z.literal("")]).optional(),
  password: passwordSchema.optional(),
  username: creatorUsernameSchema.optional(),
};

export const partnerCodeCreateSchema = partnerCodeFields
  .extend({
    ...creatorLoginFields,
    discountPercent: discount.default(0),
    offerDays: days.default(0),
    offerMonths: months.default(0),
  })
  .refine(percentCap, percentIssue)
  .refine((input) => Boolean(input.username) === Boolean(input.password), {
    message: "A login needs both a username and a password.",
    path: ["password"],
  });

/** Built from the fields without defaults: `.partial()` kept them, so every edit reset the offer to 0 (P7-24). */
export const partnerCodeUpdateSchema = partnerCodeFields
  .omit({ code: true })
  .partial()
  .extend({ ...creatorLoginFields, status: z.enum(["ACTIVE", "INACTIVE"]).optional() })
  .refine(percentCap, percentIssue);

export const hostelReferralInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  hostelId: z.string().trim().optional(),
  name: z.string().trim().max(120).optional(),
});
