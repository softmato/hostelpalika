import type { NextRequest } from "next/server";

import { handleRouteError, successResponse } from "@/lib/api-response";
import { rateLimitPublicForm } from "@/lib/rate-limit";
import { createSalesLead, salesLeadSchema } from "@/modules/feedback/feedback.service";
import { assertOurAddress } from "@/modules/native-brand/native-brand.service";

export const runtime = "nodejs";

/** Contact sales on /native-branding: a hostel that wants its own name, address and app. */
export async function POST(request: NextRequest) {
  try {
    await assertOurAddress();

    const limited = rateLimitPublicForm(request, { limit: 5, namespace: "sales-lead", windowMs: 60 * 60 * 1000 });
    if (limited) return limited;

    await createSalesLead(salesLeadSchema.parse(await request.json()));

    return successResponse({ sent: true }, "Thanks. We will call you.", { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
