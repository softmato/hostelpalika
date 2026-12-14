import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelAdminPrincipal } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { getPlanAddons, setPlanAddons } from "@/modules/billing/plan-addons.service";

export const runtime = "nodejs";

const bodySchema = z.object({
  on: z.boolean(),
  slug: z.string().trim().min(1).max(80),
});

/**
 * The add-on switch on Plan billing. On a running plan, switching one on raises
 * a bill for the days left; it opens once that is paid.
 */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelAdminPrincipal(request);
    const hostelId = principal.hostelIds?.[0];

    if (!hostelId) {
      throw Object.assign(new Error("No hostel in scope."), { errorCode: "NO_HOSTEL", status: 400 });
    }

    const { on, slug } = bodySchema.parse(await request.json());
    const addons = await getPlanAddons(hostelId);
    const row = addons.find((addon) => addon.slug === slug);

    if (!row || row.state === "included") {
      throw Object.assign(new Error("This add-on is not sold on your plan."), {
        errorCode: "ADDON_NOT_OFFERED",
        status: 409,
      });
    }

    await setPlanAddons(
      hostelId,
      addons
        .filter((addon) => (addon.slug === slug ? on : addon.on && addon.state !== "included"))
        .map((addon) => addon.slug),
      principal.userId,
      { between: true },
    );

    return successResponse({ addons: await getPlanAddons(hostelId) }, on ? "Add-on switched on" : "Add-on switched off");
  } catch (error) {
    return handleRouteError(error);
  }
}
