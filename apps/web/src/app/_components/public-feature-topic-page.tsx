import Image from "next/image";
import Link from "next/link";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { ContentSectionIcon } from "@/components/content-sections";
import { ArrowRight, BadgeCheck } from "@/components/icons";
import type { FeatureTopic } from "@/lib/feature-topics";

import { FactTable, OwnerCallout, SeoChip, SeoCrumbs, SeoFaq } from "./public-seo-blocks";
import { PublicShell } from "./shared";

/**
 * `/features/[slug]` for one job a hostel owner searches by name — rent
 * reminders, accounting, inventory. The answer and the real screen come first,
 * then what it does, how it runs, one table and the questions. Server rendered;
 * the words are in `lib/feature-topics.ts`.
 */
export function FeatureTopicPage({
  others,
  parent,
  planName,
  topic,
  trialDays,
}: {
  others: FeatureTopic[];
  parent: { headline: string; href: string } | null;
  planName: string | null;
  topic: FeatureTopic;
  trialDays: number;
}) {
  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-20 pt-8 sm:px-6">
        <SeoCrumbs
          items={[
            { name: "Home", path: "/" },
            { name: "Features", path: "/features" },
            { name: topic.label, path: `/features/${topic.slug}` },
          ]}
        />

        <header className="grid items-center gap-10 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <h1 className="font-heading text-4xl font-bold leading-[1.08] tracking-tight text-foreground sm:text-5xl">
              {topic.headline}
            </h1>
            <p className="mt-5 text-lg leading-relaxed text-muted-foreground">{topic.answer}</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90"
                href="/register-hostel"
              >
                Start free
                <ArrowRight className="size-4" />
              </Link>
              <Link
                className="inline-flex items-center rounded-lg border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-foreground transition hover:border-primary/50"
                href="/plans-pricing"
              >
                See plans & pricing
              </Link>
            </div>
            <p className="mt-4 flex items-center gap-1.5 text-sm font-semibold text-primary">
              <BadgeCheck className="size-4 shrink-0" />
              {trialDays}-day free trial with every feature
              {planName ? `, then in the ${planName} plan` : ""}
            </p>
          </div>
          <Image
            alt={topic.alt}
            className="h-auto w-full"
            height={1024}
            priority
            sizes="(min-width: 1024px) 620px, 100vw"
            src={topic.image}
            width={1536}
          />
        </header>

        <section className="mt-16">
          <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            What it does
          </h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {topic.points.map((point) => (
              <li className="rounded-2xl border border-border bg-surface p-5" key={point.title}>
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <ContentSectionIcon className="size-5" slug={point.icon} />
                </span>
                <h3 className="mt-4 font-heading text-base font-bold text-foreground">{point.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{point.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <div className="mt-16 grid gap-12 lg:grid-cols-2">
          <section>
            <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              How it works
            </h2>
            <ol className="mt-6">
              {topic.steps.map((step, index) => (
                <li className="relative flex gap-4 pb-7 last:pb-0" key={step.title}>
                  {index < topic.steps.length - 1 ? (
                    <span aria-hidden className="absolute bottom-0 left-[1.0625rem] top-9 w-0.5 bg-primary/20" />
                  ) : null}
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary font-heading text-sm font-bold text-primary-foreground">
                    {index + 1}
                  </span>
                  <div className="pt-1">
                    <h3 className="font-heading text-base font-bold text-foreground">{step.title}</h3>
                    <p className="mt-1 leading-relaxed text-muted-foreground">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {topic.table.title}
            </h2>
            <FactTable className="mt-6" head={topic.table.head} rows={topic.table.rows} />
          </section>
        </div>

        <SeoFaq entries={topic.faq} title="Questions hostel owners ask" />

        <nav aria-label="Related" className="mt-16">
          <h2 className="font-heading text-xl font-bold text-foreground">Read next</h2>
          <div className="mt-4 flex flex-wrap gap-2">
            {parent && !topic.related.some((link) => link.href === parent.href) ? (
              <SeoChip href={parent.href} label={parent.headline} />
            ) : null}
            {topic.related.map((link) => (
              <SeoChip key={link.href} {...link} />
            ))}
            {others
              .filter((other) => !topic.related.some((link) => link.href === `/features/${other.slug}`))
              .map((other) => (
                <SeoChip href={`/features/${other.slug}`} key={other.slug} label={other.label} />
              ))}
            <SeoChip href="/hostel-management-software" label="Hostel management software for Nepal" />
          </div>
        </nav>

        <div className="mt-16">
          <OwnerCallout
            body="Rooms, rent, food, staff and parents run from the same account and the same app."
            title={`Try ${PLATFORM_NAME} in your own hostel`}
          />
        </div>
      </div>
    </PublicShell>
  );
}
