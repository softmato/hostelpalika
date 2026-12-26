import type { Metadata } from "next";
import type { ReactNode } from "react";

import type { GuideReader } from "@hostel/shared/guide/guide";

import { GuideShell } from "@/app/_components/guide/guide-shell";
import { guideNav, guideSearchIndex, loadGuide } from "@/lib/guide-access";

/** Private (route-access.ts): never a search result, never a link preview. */
export const metadata: Metadata = { robots: { follow: false, index: false }, title: "User guide" };

/** Where "Back to portal" goes when this tab has not been on a portal page yet. The proxy sends each role on to its own. */
const HOME: Record<GuideReader, string> = {
  all: "/platform/dashboard",
  cook: "/cook",
  guardian: "/guardian/dashboard",
  owner: "/hostel-admin/dashboard",
  resident: "/resident/dashboard",
  visitor: "/",
  warden: "/hostel-admin/dashboard",
};

/** Asks the API as this reader, so every guide page renders per reader (never one copy for all). */
export default async function GuideLayout({ children }: { children: ReactNode }) {
  const payload = await loadGuide();
  return (
    <GuideShell home={HOME[payload?.reader ?? "visitor"]} nav={payload ? guideNav(payload) : []} search={payload ? guideSearchIndex(payload) : []}>
      {children}
    </GuideShell>
  );
}
