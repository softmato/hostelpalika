import type { NextRequest } from "next/server";

import { errorResponse, handleRouteError, successResponse } from "@/lib/api-response";
import { validateCronRequest } from "@/lib/cron-auth";
import { recheckBacklinks } from "@/modules/hostels/hostel-backlink.service";

export const runtime = "nodejs";
// Each link is a fetch of up to 8 s; a batch of 30 needs the headroom.
export const maxDuration = 300;

/** Cron: re-check hostels' saved backlinks that are over a week old (`docs/CRON.md`). */
export async function POST(request: NextRequest) {
  try {
    const auth = validateCronRequest(request);

    if (!auth.ok) {
      return errorResponse(auth.error, auth.status === 401 ? "UNAUTHORIZED" : "CRON_NOT_CONFIGURED", auth.status);
    }

    return successResponse(await recheckBacklinks(), "Backlinks rechecked");
  } catch (error) {
    return handleRouteError(error);
  }
}
