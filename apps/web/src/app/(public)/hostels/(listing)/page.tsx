import type { Metadata } from "next";

import type { PublicHostel } from "@/app/_components/public-hostel-data";
import { PublicHostelListingPage } from "@/app/_components/public-hostel-listing-page";
import { staticPageMetadata } from "@/lib/seo-config";
import { HOSTELS_TAG, serverApi } from "@/lib/server-api";

export function generateMetadata(): Promise<Metadata> {
  return staticPageMetadata("hostels");
}

/** Server-read so the first HTML lists every hostel (crawlers saw a skeleton before). */
async function loadHostels(): Promise<PublicHostel[] | undefined> {
  try {
    const { hostels } = await serverApi<{ hostels: PublicHostel[] }>("/api/v1/public/hostels", {
      tags: [HOSTELS_TAG],
    });
    return hostels;
  } catch {
    return undefined; // the client query fetches it instead
  }
}

export default async function HostelListingPage() {
  return <PublicHostelListingPage initialHostels={await loadHostels()} />;
}
