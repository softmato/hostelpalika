import type { NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { testGatewayConnection } from "@/modules/finance/gateway/gateway-config.service";
import { GATEWAY_PROVIDERS } from "@/modules/finance/gateway/gateway-config.validation";
import { resolveAdminHostelId } from "@/modules/hostels/hostel.service";

export const runtime = "nodejs";

const testSchema = z.object({
  hostelId: z.string().optional(),
  provider: z.enum(GATEWAY_PROVIDERS),
});

/**
 * "Check connection" on payment setup: logs in to Fonepay with the stored login
 * and this hostel's key. Pays nothing and creates nothing. Go: `testGateway`.
 */
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "managePaymentProfile");
    const input = testSchema.parse(await request.json());
    const hostelId = resolveAdminHostelId(principal, input.hostelId);

    return successResponse(
      await testGatewayConnection(hostelId, input.provider),
      "Fonepay accepted the login",
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
