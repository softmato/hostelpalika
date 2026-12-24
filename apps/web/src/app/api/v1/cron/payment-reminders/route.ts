import type { NextRequest } from "next/server";

import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { validateCronRequest } from "@/lib/cron-auth";
import { raiseDueRenewals } from "@/modules/billing/plan-renewal-sweep.service";
import { sendTrialEndingReminders } from "@/modules/billing/trial-reminders.service";
import { runNativeRenewals } from "@/modules/native-brand/native-billing.service";
import { runPaymentReminders } from "@/modules/finance/dunning.service";
import { sendAdminPaymentDigest } from "@/modules/finance/finance-notify";
import { sendLeavingReminders } from "@/modules/move-checklist/leaving-notice.service";
import { sendKycReminders } from "@/modules/hostels/kyc-reminders.service";

export const runtime = "nodejs";
// Emails are external I/O; a large hostel roster needs more than the default.
export const maxDuration = 60;

/**
 * Cron: daily payment reminders and overdue chases (PHASES.md §3.1).
 * Idempotent within a day — reminders fire on an exact day offset from the due
 * date, overdue chases on a decaying schedule.
 *
 * Then the hostel admins' one payments email of the day
 * (`sendAdminPaymentDigest`).
 *
 * Residents' rent only. Plan payment reminders, and the resident fee pushes,
 * are automatic rows on the superadmin Push tab, sent by `platform-push`.
 *
 * First, each plan ending within a week gets its next bill
 * (`raiseDueRenewals`), so the 08:00 plan reminders have it to remind about;
 * and a trial with no plan bought is told when it ends (`sendTrialEndingReminders`).
 *
 * Auth: `x-cron-secret` (or `Authorization: Bearer <CRON_SECRET>`) header only.
 * Scheduled via cron-job.org with a POST request — see `docs/CRON.md`.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = validateCronRequest(request);

    if (!auth.ok) {
      return errorResponse(
        auth.error,
        auth.status === 401 ? "UNAUTHORIZED" : "CRON_NOT_CONFIGURED",
        auth.status,
      );
    }

    const renewals = await raiseDueRenewals();
    const trials = await sendTrialEndingReminders();
    // Native Branding: the next bill, and its notices to the owner (Go: `billing.NativeRenewals`).
    const native = await runNativeRenewals().catch(() => ({ error: "Native Branding renewals failed." }));
    const reminders = await runPaymentReminders();
    const digest = await sendAdminPaymentDigest();
    // Move-out notices (E5): the day before, on the day, and after it until done.
    const leaving = await sendLeavingReminders().catch(() => ({ leavingReminders: 0 }));
    // Daily "Complete your KYC" naming the steps left (Go: hostels.KycReminders).
    const kycReminders = await sendKycReminders().catch(() => ({ error: "KYC reminders failed." }));

    return successResponse({ ...reminders, ...leaving, digest, kycReminders, native, renewals, trials }, "Payment reminders processed");
  } catch (error) {
    return handleRouteError(error);
  }
}
