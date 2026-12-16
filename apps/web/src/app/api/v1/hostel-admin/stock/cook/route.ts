import type { NextRequest } from "next/server";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { resolveStockActor, setCookStockActions } from "@/modules/stock/stock.service";
import { cookStockToggleSchema } from "@/lib/stock/stock.validation";

export const runtime = "nodejs";

/** The owner picks what the kitchen may do in stock (Use, Stock check, Got it, Bought). All off by default. */
export async function PUT(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const input = cookStockToggleSchema.parse(await request.json());

    return successResponse(
      await setCookStockActions(await resolveStockActor(principal), input.actions),
      input.actions.length > 0 ? "Kitchen stock access saved" : "The kitchen can no longer enter stock",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
