import { Suspense } from "react";

import { GuardianInvitePageContent } from "@/app/_components/guardian-invite-page";
import { openAtTheirs } from "@/lib/client-brand-server";

export default async function GuardianInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (token) await openAtTheirs(`/guardian-invite/${token}`, `/guardian-invite?token=${encodeURIComponent(token)}`);

  return (
    <Suspense>
      <GuardianInvitePageContent />
    </Suspense>
  );
}
