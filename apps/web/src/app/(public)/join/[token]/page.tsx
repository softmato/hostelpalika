import type { Metadata } from "next";

import { JoinLinkRedirect } from "@/app/_components/join-link-redirect";
import { openAtTheirs } from "@/lib/client-brand-server";
import { NOINDEX } from "@/lib/seo";

export const metadata: Metadata = {
  // A hostel's private join link: never a search result.
  robots: NOINDEX,
  title: "Join your hostel",
};

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await openAtTheirs(`/join/${token}`);

  return <JoinLinkRedirect token={token} />;
}
