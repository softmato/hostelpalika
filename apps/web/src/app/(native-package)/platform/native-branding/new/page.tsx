import { DEFAULT_NATIVE_PRICE } from "@hostel/shared/plans/native-brand";
import type { Metadata } from "next";
import { Suspense } from "react";

import { PlatformNativePackagePage } from "@/app/_components/platform-native-package-page";
import { PORTAL_ROBOTS } from "@/lib/seo";
import { loadSiteConfig } from "@/lib/site-config-server";

export const metadata: Metadata = { robots: PORTAL_ROBOTS, title: "Native Branding" };

/** The whole window is the package, as it is for an owner. Who may open it: `proxy.ts`, with the rest of `/platform`. */
export default async function PlatformNativePackageRoute() {
  const { plans } = await loadSiteConfig();

  return (
    <Suspense>
      <PlatformNativePackagePage list={{ ...DEFAULT_NATIVE_PRICE, ...plans.native }} />
    </Suspense>
  );
}
