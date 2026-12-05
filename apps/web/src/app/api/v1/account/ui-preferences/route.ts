import type { NextRequest } from "next/server";

import { requireApiPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { withEtag } from "@/lib/etag";
import { getUiPreference, updateUiPreference } from "@/modules/usage/ui-preference.service";
import { uiPreferenceUpdateSchema } from "@/modules/usage/usage.validation";

export const runtime = "nodejs";

/** How this account likes its web portal. An account that never chose gets the defaults. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireApiPrincipal(request);
    const preference = await getUiPreference(principal.userId);

    return withEtag(request, successResponse({ preference }, "Display preferences loaded"));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const principal = await requireApiPrincipal(request);
    const input = uiPreferenceUpdateSchema.parse(await request.json());
    const preference = await updateUiPreference(principal, input);

    return successResponse({ preference }, "Display preferences saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
