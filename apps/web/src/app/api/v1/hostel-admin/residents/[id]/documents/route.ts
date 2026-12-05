import { type NextRequest } from "next/server";
import { z } from "zod";

import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { admissionDocumentSchema } from "@/modules/residents/applicant-photo";
import { addResidentDocuments } from "@/modules/residents/resident.service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const bodySchema = z.object({ documents: z.array(admissionDocumentSchema).min(1).max(4) });

/** Staff upload a resident's citizenship / ID scan when they have not uploaded it themselves. */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const principal = await requireHostelCapability(request, "registerResidents");
    const { id } = await context.params;
    const { documents } = bodySchema.parse(await request.json());

    return successResponse(await addResidentDocuments(id, documents, principal), "Document saved");
  } catch (error) {
    return handleRouteError(error);
  }
}
