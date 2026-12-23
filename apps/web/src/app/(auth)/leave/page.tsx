import type { Metadata } from "next";
import { Suspense } from "react";

import { LeavePage } from "@/app/_components/leave-page";
import { NOINDEX } from "@/lib/seo";
import { siteUrl } from "@/lib/site";

export const metadata: Metadata = { robots: NOINDEX, title: "Opening your portal" };

export default function Leave() {
  return (
    <Suspense>
      <LeavePage ours={siteUrl()} />
    </Suspense>
  );
}
