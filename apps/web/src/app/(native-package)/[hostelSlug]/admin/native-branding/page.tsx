import { DEFAULT_NATIVE_PRICE } from "@hostel/shared/plans/native-brand";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { NativePackagePage } from "@/app/_components/native-package-page";
import { canAccessWorkspace } from "@/lib/hostel-workspace";
import { PORTAL_ROBOTS } from "@/lib/seo";
import { loadSiteConfig } from "@/lib/site-config-server";

export const metadata: Metadata = { robots: PORTAL_ROBOTS, title: "Native Branding" };

/**
 * Outside the portal's own layout on purpose: the whole window is the package, with one way
 * back (owner, 2026-12-25). The rest of `/{slug}/admin` is in `(hostel-admin)`.
 */
export default async function HostelNativeBrandingPage({ params }: { params: Promise<{ hostelSlug: string }> }) {
  const { hostelSlug } = await params;
  // Not one of theirs: their own settings, whose door turns everybody else away.
  if (!(await canAccessWorkspace(hostelSlug))) redirect("/hostel-admin/settings");

  const { plans } = await loadSiteConfig();

  return <NativePackagePage adminBase={`/${hostelSlug}/admin`} list={{ ...DEFAULT_NATIVE_PRICE, ...plans.native }} />;
}
