import { useCallback } from "react";

import { useResource } from "@/hooks/use-resource";
import type { PayInstructions } from "@/lib/finance-api";
import { residentQuery } from "@/lib/resident-queries";

/**
 * True once we know the hostel is paid by hand, so "I've paid" and the share guide
 * have a use. With online payment on there is no proof to send. It is the pay
 * screen's own request, so that screen then opens without a wait.
 */
export function usePaidByHand(invoiceId: string | undefined): boolean {
  const query = residentQuery.payInstructions(invoiceId ?? "");
  // Stable per invoice: `useResource` asks again whenever its loader changes.
  const load = useCallback(
    async () => (invoiceId ? residentQuery.payInstructions(invoiceId).load() : null),
    [invoiceId],
  );
  const { data, error } = useResource<PayInstructions | null>(load, {
    cacheKey: invoiceId ? query.key : undefined,
    topics: query.topics,
  });

  return error !== null || Boolean(data && !data.methods.some((method) => method.kind === "GATEWAY"));
}
