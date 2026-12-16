import type { NextRequest } from "next/server";

import { requireApiPrincipal, requireHostelCapability } from "@/lib/api-auth";
import { Role } from "@/lib/roles";

/**
 * Stock routes the kitchen may use too: staff need `manageStock`; a cook passes
 * here and `resolveStockActor` / `assertCookAction` then hold it to the switches
 * the owner turned on.
 */
export async function requireStockPrincipal(request: NextRequest) {
  const principal = await requireApiPrincipal(request);

  return principal.role === Role.COOK ? principal : requireHostelCapability(request, "manageStock");
}
