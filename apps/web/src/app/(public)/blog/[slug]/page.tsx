import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ArticlePage } from "@/app/_components/public-articles";
import { JsonLd } from "@/components/json-ld";
import { ARTICLES, findArticle, type Article } from "@/lib/articles";
import { articleJsonLd, breadcrumbJsonLd, faqJsonLd } from "@/lib/json-ld";
import { ogImagePath, pageMetadata } from "@/lib/seo";

type PageParams = { params: Promise<{ slug: string }> };

const eyebrow = (article: Article) => (article.audience ? "Guide for students" : "Guide for hostel owners");

function pictureOf(article: Article) {
  const image = article.sections.find((section) => section.image)?.image;

  return image && { alt: image.alt, url: image.src };
}

export const dynamicParams = false;

export function generateStaticParams() {
  return ARTICLES.map((article) => ({ slug: article.slug }));
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const article = findArticle((await params).slug);
  if (!article) return {};
  return pageMetadata({
    description: article.description,
    eyebrow: eyebrow(article),
    // The card's font has no Nepali letters, so that guide shows its screen instead.
    image: article.language ? pictureOf(article) : undefined,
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
            image: pictureOf(article)?.url ?? ogImagePath(article.title, eyebrow(article)),
            language: article.language,
            modified: article.updated,
            path,
            published: article.published,
            title: article.title,
          }),
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Guides", path: "/blog" },
            { name: article.label, path },
          ]),
          faqJsonLd(article.faq),
        ]}
      />
      <ArticlePage article={article} />
    </>
  );
}
