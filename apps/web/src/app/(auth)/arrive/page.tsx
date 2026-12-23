import type { Metadata } from "next";
import { Suspense } from "react";

import { ArrivePage } from "@/app/_components/arrive-page";
import { NOINDEX } from "@/lib/seo";
import { siteUrl } from "@/lib/site";

export const metadata: Metadata = { robots: NOINDEX, title: "Signing in" };

export default function Arrive() {
  return (
    <Suspense>
      <ArrivePage ours={siteUrl()} />
    </Suspense>
  );
}
