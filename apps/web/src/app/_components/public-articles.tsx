import Link from "next/link";

import { ArrowRight } from "@/components/icons";
import type { Article } from "@/lib/articles";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

import { OwnerCallout, SeoCrumbs, SeoFaq } from "./public-seo-blocks";
import { PublicShell } from "./shared";

const BLOG = { name: "Guides", path: "/blog" };

function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  });
}

/** `/blog`: the owner guides, newest first. */
export function ArticlesIndexPage({ articles }: { articles: Article[] }) {
  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-[960px] px-4 pb-20 pt-8 sm:px-6">
        <SeoCrumbs items={[{ name: "Home", path: "/" }, BLOG]} />
        <h1 className="mt-4 font-heading text-3xl font-bold tracking-tight text-foreground md:text-4xl">
          Guides for hostel owners
        </h1>
        <p className="sr-only">
          Practical guides for running a hostel in Nepal — choosing hostel management software,
          collecting rent with eSewa and Khalti, billing in Bikram Sambat months, managing
          branches and the monthly routine.
        </p>
        <ul className="mt-8 grid gap-4">
          {articles.map((article) => (
            <li key={article.slug}>
              <Link
                className="hp-card group block rounded-2xl border border-border bg-surface p-6 transition hover:border-primary/50"
                href={`/blog/${article.slug}`}
              >
                <h2 className="font-heading text-lg font-bold text-foreground group-hover:text-primary">
                  {article.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{article.description}</p>
                <span className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-primary">
                  Read the guide
                  <ArrowRight className="size-4" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </PublicShell>
  );
}

/** `/blog/[slug]`: answer first, then the sections, the FAQ and where to go next. */
export function ArticlePage({ article }: { article: Article }) {
  return (
    <PublicShell>
      <article className="mx-auto w-full max-w-[760px] px-4 pb-20 pt-8 sm:px-6">
        <SeoCrumbs
          items={[{ name: "Home", path: "/" }, BLOG, { name: article.title, path: `/blog/${article.slug}` }]}
        />
        <h1 className="mt-4 font-heading text-3xl font-bold leading-tight tracking-tight text-foreground md:text-4xl">
          {article.title}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          By the {PLATFORM_NAME} team · Updated{" "}
          <time dateTime={article.updated}>{formatDate(article.updated)}</time>
        </p>

        <div className="mt-6 rounded-2xl border border-primary/25 bg-primary/5 p-5">
          <p className="text-xs font-bold uppercase tracking-wide text-primary">Short answer</p>
          <p className="mt-1.5 leading-relaxed text-foreground">{article.answer}</p>
        </div>

        {article.sections.map((section) => (
          <section className="mt-10" key={section.heading}>
            <h2 className="font-heading text-xl font-bold text-foreground sm:text-2xl">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p className="mt-3 leading-relaxed text-muted-foreground" key={paragraph.slice(0, 40)}>
                {paragraph}
              </p>
            ))}
            {section.list ? (
              <ul className="mt-4 list-disc space-y-2 pl-5 leading-relaxed text-muted-foreground marker:text-primary">
                {section.list.map((item) => (
                  <li key={item.slice(0, 40)}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}

        <SeoFaq entries={article.faq} title="Questions" />

        <nav aria-label="Related" className="mt-12">
          <h2 className="font-heading text-lg font-bold text-foreground">Read next</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {article.related.map((link) => (
              <li key={link.href}>
                <Link
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-foreground transition hover:border-primary/50 hover:text-primary"
                  href={link.href}
                >
                  {link.label}
                  <ArrowRight className="size-3.5" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-12">
          <OwnerCallout
            body={`Rooms, automatic Bikram Sambat billing, eSewa and Khalti checks, staff roles, parents and branches — in one app for your whole team.`}
            title={`Run your hostel on ${PLATFORM_NAME}`}
          />
        </div>
      </article>
    </PublicShell>
  );
}
