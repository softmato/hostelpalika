import type { Metadata } from "next";

import { ArticlesIndexPage } from "@/app/_components/public-articles";
import { JsonLd } from "@/components/json-ld";
import { ARTICLES } from "@/lib/articles";
import { breadcrumbJsonLd, itemListJsonLd } from "@/lib/json-ld";
import { pageMetadata } from "@/lib/seo";

/** The owner guides: the supporting articles of the hostel-management-software cluster. */
export const metadata: Metadata = pageMetadata({
  description:
    "Guides for hostel owners in Nepal: choosing hostel management software, collecting rent with eSewa and Khalti, Bikram Sambat billing, branches and the monthly routine.",
  path: "/blog",
  title: "Hostel Management Guides for Owners in Nepal",
});

export default function BlogPage() {
  return (
    <>
      <JsonLd
        data={[
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Guides", path: "/blog" },
          ]),
          itemListJsonLd(
            "Guides for hostel owners",
            ARTICLES.map((article) => ({ name: article.title, path: `/blog/${article.slug}` })),
          ),
        ]}
      />
      <ArticlesIndexPage articles={ARTICLES} />
    </>
  );
}
