import type { Metadata } from "next";

import type { PublicHostel } from "@/app/_components/public-hostel-data";
import { PublicHostelListingPage } from "@/app/_components/public-hostel-listing-page";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbJsonLd, itemListJsonLd } from "@/lib/json-ld";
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
  const hostels = await loadHostels();

  return (
    <>
      <JsonLd
        data={[
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Hostels", path: "/hostels" },
          ]),
          hostels?.length
            ? itemListJsonLd(
                "Hostels in Nepal",
                hostels.map((hostel) => ({ name: hostel.name, path: `/hostels/${hostel.slug}` })),
              )
            : null,
        ]}
      />
      <PublicHostelListingPage initialHostels={hostels} />
    </>
  );
}
