import type { Metadata } from "next";

import { ArticlesIndexPage } from "@/app/_components/public-articles";
import { JsonLd } from "@/components/json-ld";
import { ARTICLES } from "@/lib/articles";
import { breadcrumbJsonLd, itemListJsonLd } from "@/lib/json-ld";
import { pageMetadata } from "@/lib/seo";

/** The owner guides: the supporting articles of the hostel-management-software cluster. */
export const metadata: Metadata = pageMetadata({
  description:
    "Free hostel guides for Nepal: starting a hostel, Kathmandu rules, agreement and house rules formats, reminder messages, software, and choosing a hostel.",
  path: "/blog",
  title: "Hostel Guides for Owners & Students in Nepal",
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
            "Hostel guides for Nepal",
            ARTICLES.map((article) => ({ name: article.title, path: `/blog/${article.slug}` })),
          ),
        ]}
      />
      <ArticlesIndexPage articles={ARTICLES} />
    </>
  );
}
