import type { Metadata } from "next";

import { CommunityPageContent } from "@/app/_components/community-page";
import { PageCrumbs } from "@/components/json-ld";
import { staticPageMetadata } from "@/lib/seo-config";

export function generateMetadata(): Promise<Metadata> {
  return staticPageMetadata("community");
}

export default function CommunityPage() {
  return (
    <>
      <PageCrumbs name="Community" path="/community" />
      <h1 className="sr-only">Hostel community in Nepal</h1>
      <CommunityPageContent />
    </>
  );
}
