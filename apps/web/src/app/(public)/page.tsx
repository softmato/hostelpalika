import type { Metadata } from "next";

import {
  mapPublicHostelToSummary,
  type PublicHostel,
} from "@/app/_components/public-hostel-data";
import { HOME_FAQ, HOME_GUIDE_SLUGS } from "@/app/_components/public-home-content";
import { PublicHomePage } from "@/app/_components/public-home-page";
import type { HostelSummary } from "@/app/_components/public-hostel-types";
import { JsonLd } from "@/components/json-ld";
import { ARTICLES } from "@/lib/articles";
import { faqJsonLd } from "@/lib/json-ld";
import { staticPageMetadata } from "@/lib/seo-config";
import { HOSTELS_TAG, serverApi } from "@/lib/server-api";

export function generateMetadata(): Promise<Metadata> {
  return staticPageMetadata("home");
}

/**
 * The home page is the listing's shop window, so its cards are read on the
 * server: a crawler — and anyone on a slow connection — gets real hostels in the
 * first response rather than an empty grid that fills in later.
 *
 * A failed read must not take the marketing page down with it; the sections then
 * show the same empty state a platform with no hostels yet would show.
 */
async function loadHostels(): Promise<HostelSummary[]> {
  try {
    const { hostels } = await serverApi<{ hostels: PublicHostel[] }>("/api/v1/public/hostels", { tags: [HOSTELS_TAG] });
    return (hostels as PublicHostel[]).map(mapPublicHostelToSummary);
  } catch {
    return [];
  }
}

/** Only the title and slug travel to the page; the articles themselves stay on the server. */
const GUIDES = HOME_GUIDE_SLUGS.flatMap((slug) =>
  ARTICLES.filter((article) => article.slug === slug).map(({ title }) => ({ slug, title })),
);

export default async function HomePage() {
  return (
    <>
      <JsonLd data={faqJsonLd(HOME_FAQ)} />
      <PublicHomePage guides={GUIDES} hostels={await loadHostels()} />
    </>
  );
}
