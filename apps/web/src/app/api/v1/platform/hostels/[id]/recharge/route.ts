import type { NextRequest } from "next/server";
import { z } from "zod";

import { handleRouteError, successResponse } from "@/lib/api-response";
import { requireSuperadminPrincipal } from "@/lib/api-auth";
import { rechargeSubscription } from "@/modules/billing/subscription.service";
import { liftHostelSuspension } from "@/modules/hostels/hostel-suspension";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { PLAN_DUE_NOTIFICATION_TYPE } from "@/modules/notifications/push-routing";
import { resolveHostelAdminContacts } from "@/modules/residents/resident-notify";
import { emailDate } from "@hostel/shared/email/templates/layout";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export const runtime = "nodejs";

const rechargeSchema = z.object({
  months: z.coerce.number().int().min(1).max(12),
  planId: z.string().trim().min(1),
});

/**
 * Superadmin recharge: adds months of a plan on top of what the hostel has
 * running and makes that plan the live one. No payment is taken or checked.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const principal = await requireSuperadminPrincipal(request);
    const { id } = await context.params;
    const input = rechargeSchema.parse(await request.json());
    const result = await rechargeSubscription(id, input, principal.userId);

    // Recharged means paid up, so a running suspension has no reason left.
    await liftHostelSuspension(id, { actorId: principal.userId, cause: "LIFTED" });
    await notifyRecharged(id, result.planName, result.currentPeriodEnd).catch(() => undefined);

    return successResponse(result, "Plan recharged");
  } catch (error) {
    return handleRouteError(error);
  }
}

/**
 * Bell + push to the hostel's admins. `PLAN_DUE` opens Billing; the PAYMENT
 * topic refetches the plan, which shows the app's "Plan recharged" sheet.
 */
async function notifyRecharged(hostelId: string, planName: string, end: Date) {
  const contacts = await resolveHostelAdminContacts(hostelId);
  const body = `Your ${planName} plan is recharged until ${emailDate(end)}. Enjoy!`;

  await Promise.all(
    contacts
      .filter((contact) => contact.userId)
      .map((contact) =>
        createInAppNotification({
          body,
          category: "PAYMENT",
          data: { reason: "PLAN_RECHARGED", type: PLAN_DUE_NOTIFICATION_TYPE },
          hostelId,
          priority: "HIGH",
          title: "Plan recharged",
          userId: contact.userId!,
        }).catch(() => undefined),
      ),
  );
}
