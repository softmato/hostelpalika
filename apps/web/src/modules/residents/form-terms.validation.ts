import { z } from "zod";

/**
 * What staff set on the Check screen when they add someone who already lives
 * here (`POST /existing/one`). The hostel's money is the hostel's call: the
 * resident's own form never sets any of it. Mirrors the Go `FormTerms`.
 */
export const formTermsSchema = z.object({
  /** The last day the hostel was already paid for. Mid-month, the rest is billed prorated. */
  paidThrough: z.coerce.date().optional(),
  /** Replaces the rate card for this resident (`Resident.monthlyFee`). */
  rentOverride: z.coerce.number().int("Write rupees without paisa.").min(0).max(10_000_000).nullable().optional(),
  feeReason: z.string().trim().max(120).optional(),
  /** Puts the deposit on a bill. Off, it is only recorded as collected. */
  billDeposit: z.boolean().optional(),
  /** Billed when above zero. */
  admissionFee: z.coerce.number().int("Write rupees without paisa.").min(0).max(10_000_000).optional(),
});
