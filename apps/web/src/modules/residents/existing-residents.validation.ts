import { z } from "zod";

import { admissionDocumentSchema, applicantPhotoSchema } from "@/modules/residents/applicant-photo";
import { formTermsSchema } from "@/modules/residents/form-terms.validation";
import { residentDetailsSchema } from "@/modules/residents/resident-details";

/**
 * Inputs for the existing-residents list (docs/EXISTING_RESIDENTS.md).
 *
 * Loose on purpose. A half-typed row is a normal state for this list — a warden
 * adds the name now and the rent later — so the only things refused here are
 * shapes that cannot be stored. Whether a row is *right* is the check step's job,
 * and it answers in words the screen can show under the field.
 */

/**
 * Bounded like the register form's fees: a date typed into the deposit box was
 * stored as Rs 500,020,260,515 (ch 23).
 */
export const MAX_ROW_RUPEES = 10_000_000;

const rupees = z.coerce
  .number()
  .int("Write rupees without paisa.")
  .min(0)
  .max(MAX_ROW_RUPEES, "That is too much for one resident. Check the amount.");

export const existingResidentRowSchema = z.object({
  /** The row's id when it already exists on the list; absent for a new row. */
  id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  admissionDue: rupees.default(0),
  depositDue: rupees.default(0),
  depositPaid: rupees.default(0),
  email: z.string().trim().max(160).default(""),
  fullName: z.string().trim().max(120).default(""),
  joinedDate: z.coerce.date().nullable().default(null),
  monthlyRent: rupees.nullable().default(null),
  oldDues: rupees.default(0),
  /** Rent already paid towards the oldest month due. */
  partPaid: rupees.default(0),
  paidTill: z
    .string()
    .regex(/^\d{4}-\d{2}(-\d{2})?$/, "Choose a month.")
    .nullable()
    .default(null),
  phone: z.string().trim().max(24).default(""),
  /** `101` — needed when the hostel keeps floors and rooms. */
  roomNumber: z.string().trim().max(20).default(""),
  roomType: z.string().trim().max(80).default(""),
});

/**
 * A line of the sheet: the list's own columns, and the admission form as far as
 * the hostel can fill it. Left out, each of these stays as the line has it (an
 * older app never sends them); `null` clears it.
 */
export const existingResidentSheetRowSchema = existingResidentRowSchema.extend({
  details: residentDetailsSchema.nullable().optional(),
  idDocument: applicantPhotoSchema.nullable().optional(),
  photo: applicantPhotoSchema.nullable().optional(),
  residentType: z.enum(["STUDENT", "WORKING_PROFESSIONAL", "OTHER"]).optional(),
});

export type ExistingResidentSheetRowInput = z.infer<typeof existingResidentSheetRowSchema>;

export const existingResidentRowsSchema = z.object({
  rows: z.array(existingResidentSheetRowSchema).max(500, "A list can hold 500 residents."),
});

export const existingResidentsFileSchema = z.object({
  /** The file itself, base64. Small by design — the reader refuses over 2 MB. */
  contentBase64: z.string().min(1).max(3_000_000),
  fileName: z.string().trim().max(200).default("residents.xlsx"),
});

export const existingResidentsScopeSchema = z.object({
  hostelId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
});

export type ExistingResidentRowInput = z.infer<typeof existingResidentRowSchema>;

/** One scanned person, added straight off the intake's bed step. */
export const scannedExistingResidentSchema = existingResidentRowSchema.omit({ id: true }).extend({
  userResidentId: z.string().trim().min(1).max(200).optional(),
  /** The admission form, when the desk has one — kept on the resident (`resident-details.ts`). */
  details: residentDetailsSchema.optional(),
  /** The Form QR submission this add answers; marked ADDED. */
  admissionFormId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  photo: applicantPhotoSchema.optional(),
  documents: z.array(admissionDocumentSchema).max(4).optional(),
}).extend(formTermsSchema.shape).refine(
  (input) => input.rentOverride == null || (input.feeReason ?? "").length >= 3,
  { message: "Say why this resident pays a different fee.", path: ["feeReason"] },
);

/* -------------------------------------------------------------------------- */
/* Join link — residents sending their own request                            */
/* -------------------------------------------------------------------------- */

export const joinLinkUpdateSchema = z.object({
  cap: z.coerce.number().int().min(1, "Allow at least 1 request.").max(2000).optional(),
  enabled: z.boolean().optional(),
  /** A new token: every copy of the old link stops working. */
  renew: z.literal(true).optional(),
});

/** What the person types. Name, phone and face come from their ID card. */
export const joinRequestSchema = z.object({
  depositPaid: rupees.default(0),
  joinedDate: z.coerce.date().nullable().default(null),
  note: z.string().trim().max(300).default(""),
  paidTill: z.string().regex(/^\d{4}-\d{2}$/, "Choose if this month's rent is paid."),
  partPaid: rupees.default(0),
  roomType: z.string().trim().min(1, "Choose your room type.").max(80),
});

export type JoinRequestInput = z.infer<typeof joinRequestSchema>;

export const joinDecisionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    /** Their numbered room, picked by the staff adding them. */
    roomNumber: z.string().trim().max(20).optional(),
    /** The Check screen: staff decide the room type, deposit and money, not the request. */
    roomType: z.string().trim().max(80).optional(),
    depositPaid: z.coerce.number().int().min(0).max(10_000_000).nullable().optional(),
    ...formTermsSchema.shape,
  }),
  z.object({
    action: z.literal("reject"),
    reason: z.string().trim().min(3, "Say what they need to fix.").max(300),
  }),
]);
