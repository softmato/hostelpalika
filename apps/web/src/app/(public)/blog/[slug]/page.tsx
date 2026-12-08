import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ArticlePage } from "@/app/_components/public-articles";
import { JsonLd } from "@/components/json-ld";
import { ARTICLES, findArticle } from "@/lib/articles";
import { articleJsonLd, breadcrumbJsonLd, faqJsonLd } from "@/lib/json-ld";
import { pageMetadata } from "@/lib/seo";

type PageParams = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return ARTICLES.map((article) => ({ slug: article.slug }));
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const article = findArticle((await params).slug);
  if (!article) return {};
  return pageMetadata({
    description: article.description,
    eyebrow: "Guide for hostel owners",
    keywords: article.keywords,
    path: `/blog/${article.slug}`,
    title: article.title,
  });
}

export default async function ArticleRoute({ params }: PageParams) {
  const article = findArticle((await params).slug);
  if (!article) notFound();

  const path = `/blog/${article.slug}`;
  return (
    <>
      <JsonLd
        data={[
          articleJsonLd({
            description: article.description,
            modified: article.updated,
            path,
            published: article.published,
            title: article.title,
          }),
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Guides", path: "/blog" },
            { name: article.title, path },
          ]),
          faqJsonLd(article.faq),
        ]}
      />
      <ArticlePage article={article} />
    </>
  );
}
