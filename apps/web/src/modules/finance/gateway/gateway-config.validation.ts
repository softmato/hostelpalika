import { FONEPAY_SECRET_MAX, secretKeyProblem } from "@hostel/shared/utils/fonepay-setup";
import { z } from "zod";

/**
 * The per-provider gateway setup form (target §11.8, plan item 6.1).
 *
 * Separate from `payment-profile.validation.ts` and deliberately so: a signing
 * secret must not travel through the same general-purpose PATCH that writes
 * display text and bank account numbers. That endpoint is broad, its payload is
 * logged like any other, and widening it to carry a secret makes every future
 * field added to it a decision about secrets.
 *
 * The secret is **write-only** in both directions. There is no field to read it
 * back and no code path that returns one — see `describeSecret`.
 */

export const GATEWAY_PROVIDERS = ["ESEWA", "FONEPAY", "KHALTI"] as const;

export const gatewayConfigSaveSchema = z.object({
  /**
   * Whether this is a registered merchant account or a personal wallet.
   *
   * A personal account is accepted and stored — an owner who has only one
   * should be able to record it — but it can never be enabled for online
   * payment. The service explains why rather than the form hiding the option,
   * because the owner needs to know what to ask their bank for.
   */
  accountKind: z.enum(["MERCHANT", "PERSONAL"]).default("MERCHANT"),
  /** Whether residents should be offered this provider. */
  enabled: z.boolean().optional(),
  /** eSewa's product code, Fonepay's merchant code. Khalti leaves it empty. */
  merchantCode: z.string().trim().max(64).optional(),
  mode: z.enum(["LIVE", "SANDBOX"]).default("SANDBOX"),
  provider: z.enum(GATEWAY_PROVIDERS),
  /**
   * The signing secret. Omitted means "leave whatever is stored alone", which is
   * what the form sends when the owner edits a merchant code without retyping a
   * key they cannot see. An empty string is rejected rather than treated as a
   * deletion — deleting a key is `DELETE`, and a blank field is far more often a
   * form that failed to populate.
   */
  // A Fonepay private key is ~1.7 KB as PEM; 8 KB still refuses a pasted file.
  secret: z.string().min(1).max(8192).optional(),
  /** Only where the provider issues a second key for callbacks. */
  webhookSecret: z.string().min(1).max(512).optional(),
  /** Fonepay only: the merchant API login the bank issued. Write-only, like the key. */
  username: z.string().min(1).max(128).optional(),
  password: z.string().min(1).max(256).optional(),
  /**
   * Fonepay only: make the RSA key pair on the server instead of pasting one. The
   * private half never leaves it; the owner sends the bank the public half.
   */
  generateKey: z.boolean().optional(),
  /** Fonepay Dynamic QR only: the bank's secret key, in place of a key pair. */
  secretKey: z.string().trim().min(1).max(FONEPAY_SECRET_MAX).optional(),
  /** Fonepay only: use the setup of another of the owner's branches (its hostel id). */
  useFrom: z.string().optional(),
  /**
   * The app lock PIN. Required whenever the save changes where online payments
   * go — a key, a login or the merchant code — and checked before anything is
   * written, as a balance adjustment is.
   */
  pin: z.string().regex(/^\d{4}$/, "Enter your 4-digit PIN.").optional(),
  /** Platform staff acting on a hostel; a hostel's own staff leave it out. */
  hostelId: z.string().optional(),
}).superRefine((input, ctx) => {
  if (input.provider !== "FONEPAY") {
    for (const key of ["username", "password", "generateKey", "secretKey", "useFrom"] as const) {
      if (input[key]) {
        ctx.addIssue({ code: "custom", message: "Only Fonepay takes this.", path: [key] });
      }
    }
  } else if (input.generateKey && input.secret) {
    ctx.addIssue({ code: "custom", message: "Paste a key or generate one, not both.", path: ["secret"] });
  } else if (input.secretKey) {
    const problem =
      input.generateKey || input.secret
        ? "A hostel has a key pair or the bank's secret key, not both."
        : secretKeyProblem(input.secretKey);

    if (problem) {
      ctx.addIssue({ code: "custom", message: problem, path: ["secretKey"] });
    }
  }
});

export type GatewayConfigSaveInput = z.infer<typeof gatewayConfigSaveSchema>;
