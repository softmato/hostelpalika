"use client";

import { useRouter } from "next/navigation";
import { memo } from "react";

import { PortalPageHeader, SectionCard } from "@/app/_components/portal-dashboard-ui";
import { ResidentCheckoutLive } from "@/app/_components/resident-checkout-live";

/**
 * An attempt opened by its own address: the return from a provider that has a page
 * of its own, or a link reopened later. A payment started on the web stays in the
 * pay modal and never comes here. Its URL is guessable and carries no authority;
 * see {@link ResidentCheckoutLive}.
 */
export const ResidentCheckoutPageContent = memo(function ResidentCheckoutPageContent({
  reference,
}: {
  reference: string;
}) {
  const router = useRouter();
  const back = () => router.push("/resident/payments");

  return (
    <div className="space-y-5">
      <PortalPageHeader description={`Reference ${reference}`} title="Pay online" />
      <SectionCard title="Your payment">
        <ResidentCheckoutLive onClose={back} onRetry={back} reference={reference} />
      </SectionCard>
    </div>
  );
});
