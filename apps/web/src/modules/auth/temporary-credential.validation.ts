import { z } from "zod";

/** One hour is the shortest useful hand-off; 30 days the longest "temporary". */
export const TEMPORARY_CREDENTIAL_MIN_HOURS = 1;
export const TEMPORARY_CREDENTIAL_MAX_HOURS = 24 * 30;

/**
 * `expiresInHours: 0` asks for a login that never expires: a hostel admin's
 * permanent extra admin login. Stored as this far date so every "active" query
 * (`expiresAt > now`) and the TTL index keep working unchanged.
 */
export const TEMPORARY_CREDENTIAL_NEVER_HOURS = 0;
export const TEMPORARY_CREDENTIAL_NEVER_EXPIRES = new Date("9999-12-31T00:00:00.000Z");

/**
 * A temporary username must be unmistakably *not* an email address: no `@`, and
 * it has to start and end with a letter or digit. `login()` routes on exactly
 * that difference, so the rule lives here rather than in a comment.
 */
export const temporaryCredentialUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(4, "Username must be at least 4 characters.")
  .max(32, "Username must be 32 characters or fewer.")
  .regex(
    /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/,
    "Use letters, digits, dots, dashes or underscores — no spaces and no @.",
  );

const temporaryCredentialEmailSchema = z.string().email("Enter a valid email address.");

/**
 * What a login is signed in with: a username, or an email address that has no
 * HostelPalika account of its own (`login()` checks real accounts first).
 */
export const temporaryCredentialLoginNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .superRefine((value, ctx) => {
    const shape = value.includes("@") ? temporaryCredentialEmailSchema : temporaryCredentialUsernameSchema;
    const result = shape.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) ctx.addIssue({ code: "custom", message: issue.message });
    }
  });

export const temporaryCredentialCreateSchema = z.object({
  expiresInHours: z.coerce
    .number()
    .int()
    .min(TEMPORARY_CREDENTIAL_NEVER_HOURS, "Pick at least one hour.")
    .max(TEMPORARY_CREDENTIAL_MAX_HOURS, "Temporary access cannot exceed 30 days.")
    // An integer of at least 0: 0 is "never", anything else is already >= 1 hour.
    .default(24),
  label: z.string().trim().max(80, "Keep the note under 80 characters.").optional(),
  /** The owner's own choice; left out, the server generates one. */
  password: z
    .string()
    .min(8, "Use at least 8 characters.")
    .max(72, "Keep the password under 72 characters.")
    .optional(),
  username: temporaryCredentialLoginNameSchema,
});

export type TemporaryCredentialCreateInput = z.infer<
  typeof temporaryCredentialCreateSchema
>;
