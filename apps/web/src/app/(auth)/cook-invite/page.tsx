import { Suspense } from "react";

import { CookInvitePageContent } from "@/app/_components/cook-invite-page";
import { openAtTheirs } from "@/lib/client-brand-server";

export default async function CookInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (token) await openAtTheirs(`/cook-invite/${token}`, `/cook-invite?token=${encodeURIComponent(token)}`);

  return (
    <Suspense>
      <CookInvitePageContent />
    </Suspense>
  );
}
