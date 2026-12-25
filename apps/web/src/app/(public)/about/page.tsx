import type { Metadata } from "next";

import { PublicAboutPage } from "@/app/_components/public-about-page";
import { PageCrumbs } from "@/components/json-ld";
import { staticPageMetadata } from "@/lib/seo-config";

export function generateMetadata(): Promise<Metadata> {
  return staticPageMetadata("about");
}

export default function AboutPage() {
  return (
    <>
      <PageCrumbs name="About" path="/about" />
      <PublicAboutPage />
    </>
  );
}
