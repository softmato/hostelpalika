import Image from "next/image";
import Link from "next/link";

import { ArrowRight } from "@/components/icons";
import { OnThisPage, sectionId } from "@/components/on-this-page";
import type { Article, ArticleSection } from "@/lib/articles";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

import { FactTable, OwnerCallout, SeoCrumbs, SeoFaq } from "./public-seo-blocks";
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

/** `/blog`: the owner guides, in the order of `ARTICLES`. */
export function ArticlesIndexPage({ articles }: { articles: Article[] }) {
  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-20 pt-8 sm:px-6">
        <SeoCrumbs items={[{ name: "Home", path: "/" }, BLOG]} />
        <h1 className="mt-4 font-heading text-3xl font-bold tracking-tight text-foreground md:text-5xl">
          Hostel guides for Nepal
        </h1>
        <p className="mt-3 max-w-2xl text-lg leading-relaxed text-muted-foreground">
          How to start, run and grow a private hostel, and how to choose one to live in.
        </p>
        <ArticleGrid articles={articles.filter((article) => !article.audience)} title="For hostel owners" />
        <ArticleGrid articles={articles.filter((article) => article.audience)} title="For students and parents" />
      </div>
    </PublicShell>
  );
}

function ArticleGrid({ articles, title }: { articles: Article[]; title: string }) {
  return (
    <section className="mt-10">
      <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground">{title}</h2>
        <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {articles.map((article) => (
            <li key={article.slug} lang={article.language}>
              <Link
                className="hp-card group flex h-full flex-col rounded-2xl border border-border bg-surface p-6 transition hover:border-primary/50"
                href={`/blog/${article.slug}`}
              >
                <h3 className="font-heading text-lg font-bold leading-snug text-foreground group-hover:text-primary">
                  {article.title}
                </h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{article.description}</p>
                <span className="mt-4 flex items-center justify-between gap-3 text-sm">
                  <span className="inline-flex items-center gap-1 font-bold text-primary">
                    {article.language ? "पढ्नुहोस्" : "Read the guide"}
                    <ArrowRight className="size-4" />
                  </span>
                  <time className="text-xs text-muted-foreground" dateTime={article.updated}>
                    {formatDate(article.updated)}
                  </time>
                </span>
              </Link>
            </li>
          ))}
        </ul>
    </section>
  );
}

function Section({ section }: { section: ArticleSection }) {
  return (
    <section className="mt-12 scroll-mt-24" id={sectionId(section.heading)}>
      <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-[1.75rem]">
        {section.heading}
      </h2>
      {section.paragraphs.map((paragraph) => (
        <p
          className="mt-4 max-w-[70ch] text-[1.0625rem] leading-[1.75] text-muted-foreground"
          key={paragraph.slice(0, 40)}
        >
          {paragraph}
        </p>
      ))}
      {section.list ? (
        <ul className="mt-5 max-w-[70ch] list-disc space-y-3 pl-5 text-[1.0625rem] leading-[1.7] text-muted-foreground marker:text-primary">
          {section.list.map((item) => (
            <li key={item.slice(0, 40)}>{item}</li>
          ))}
        </ul>
      ) : null}
      {section.samples ? (
        <dl className="mt-6 grid gap-4 md:grid-cols-2">
          {section.samples.map((sample) => (
            <div className="rounded-2xl border border-border bg-surface p-5" key={sample.label}>
              <dt className="font-heading text-sm font-bold text-primary">{sample.label}</dt>
              <dd className="mt-2 select-all whitespace-pre-line text-base leading-relaxed text-foreground">
                {sample.text}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {section.table ? <FactTable className="mt-6" {...section.table} /> : null}
      {section.image ? (
        <Image
          alt={section.image.alt}
          className="mt-8 h-auto w-full"
          height={1024}
          sizes="(min-width: 1280px) 780px, (min-width: 1024px) 70vw, 100vw"
          src={section.image.src}
          width={1536}
        />
      ) : null}
    </section>
  );
}

/**
 * `/blog/[slug]`: answer first, then the sections, the FAQ and where to go next.
 *
 * The page is as wide as the site header: the sections list on the left, the
 * words in the middle at a line that is easy to read, and what to read next on
 * the right. The side columns drop away as the screen narrows.
 */
export function ArticlePage({ article }: { article: Article }) {
  return (
    <PublicShell>
      <article className="mx-auto w-full max-w-[1360px] px-4 pb-20 pt-8 sm:px-6" lang={article.language}>
        <SeoCrumbs
          items={[{ name: "Home", path: "/" }, BLOG, { name: article.label, path: `/blog/${article.slug}` }]}
        />
        <header className="max-w-4xl">
          <h1 className="mt-4 font-heading text-3xl font-bold leading-[1.12] tracking-tight text-foreground md:text-5xl">
            {article.title}
          </h1>
          <p className="mt-4 text-sm text-muted-foreground" lang="en">
            By the {PLATFORM_NAME} team · Updated{" "}
            <time dateTime={article.updated}>{formatDate(article.updated)}</time>
          </p>
        </header>

        <div className="mt-10 grid gap-12 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_260px]">
          <OnThisPage titles={article.sections.map((section) => section.heading)} />

          <div className="min-w-0">
            <div className="rounded-2xl border border-primary/25 bg-primary/5 p-6">
              <p className="text-xs font-bold uppercase tracking-wide text-primary">
                {article.language ? "छोटो उत्तर" : "Short answer"}
              </p>
              <p className="mt-2 text-lg leading-relaxed text-foreground">{article.answer}</p>
            </div>

            {article.sections.map((section) => (
              <Section key={section.heading} section={section} />
            ))}

            {article.sources ? (
              <section className="mt-12">
                <h2 className="font-heading text-lg font-bold text-foreground">Sources</h2>
                <ul className="mt-3 space-y-2 text-sm leading-relaxed">
                  {article.sources.map((source) => (
                    <li key={source.href}>
                      <a
                        className="font-medium text-primary hover:underline"
                        href={source.href}
                        rel="noopener"
                        target="_blank"
                      >
                        {source.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <SeoFaq entries={article.faq} title={article.language ? "धेरै सोधिने प्रश्न" : "Questions"} />
          </div>

          <aside className="self-start lg:col-start-2 xl:sticky xl:top-24 xl:col-start-3">
            <nav aria-label="Related">
              <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                {article.language ? "अरू पढ्नुहोस्" : "Read next"}
              </h2>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
                {article.related.map((link) => (
                  <li key={link.href}>
                    <Link
                      className="group flex h-full items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold leading-snug text-foreground transition hover:border-primary/50 hover:text-primary"
                      href={link.href}
                    >
                      {link.label}
                      <ArrowRight className="size-4 shrink-0 text-primary" />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
        </div>

        {article.audience ? null : (
        <div className="mt-16" lang="en">
          <OwnerCallout
            body="Rooms, automatic Bikram Sambat billing, reminders, staff roles, parents and branches in one app for your whole team."
            title={`Run your hostel on ${PLATFORM_NAME}`}
          />
        </div>
        )}
      </article>
    </PublicShell>
  );
}
