import { rateLimitSubject } from "@/lib/rate-limit";
import type { NextRequest } from "next/server";
import { requireHostelCapability } from "@/lib/api-auth";
import { handleRouteError, successResponse } from "@/lib/api-response";
import { readExpenseReceipt, resolveExpenseActor } from "@/modules/finance/expenses/expense.service";
import { expenseReceiptReadSchema } from "@/modules/finance/expenses/expense.validation";
export const runtime = "nodejs";
export const maxDuration = 30;
export async function POST(request: NextRequest) {
  try {
    const principal = await requireHostelCapability(request, "recordExpenses");
    const limited = rateLimitSubject("expense-receipt-read", principal.userId, 30, 60 * 60 * 1000);
    if (limited) return limited;
    const { assetId } = expenseReceiptReadSchema.parse(await request.json());
    const actor = await resolveExpenseActor(principal);
    return successResponse(await readExpenseReceipt(actor, assetId), "Receipt read");
  } catch (error) { return handleRouteError(error); }
}
