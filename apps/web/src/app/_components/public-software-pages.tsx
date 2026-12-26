import { ArrowRight, BadgeCheck, Check, Users, X } from "@/components/icons";
import Link from "next/link";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

import { ContentSectionIcon } from "@/components/content-sections";
import { GooglePlayBadge } from "@/components/google-play-badge";
import { AreaAccordion, MoreToggle, ToggleCard } from "@/components/smooth-collapse";
import { formatNpr } from "@/lib/json-ld";
import { ROLE_LINKS } from "@/lib/role-links";
import type {
  ResolvedComparison,
  ResolvedModulePage,
  resolveSoftwarePage,
} from "@/lib/seo-config";
import { cn } from "@/lib/utils";
import type { PlanTier } from "@/lib/platform-config/site-config.validation";

import { FeatureList } from "./feature-list";
import { RegisterToApp } from "./home-getting-started";
import { HomeHeading } from "./home-heading";
import { Arrivals } from "./home-motion";
import { OwnerCallout, SeoChip, SeoCrumbs, SeoFaq, SoftmatoCredit } from "./public-seo-blocks";
import { PublicShell } from "./shared";
import { SoftwareFeatureExplorer } from "./software-feature-explorer";
import { SoftwareHero } from "./software-hero";
import { SoftwareScaleBand } from "./software-scale-band";
import { ExtrasSection, ModuleAtlas, RolesSection, WorkflowSection } from "./software-overview";

/**
 * The pages written for hostel owners searching for software: the
 * `/hostel-management-software` pillar, `/features`, and the `/vs` comparisons. Server components; the words come from Website Config
 * → SEO and the facts (modules, services, prices) from the plans catalogue.
 */

const PRIMARY_BUTTON =
  "inline-flex items-center gap-1.5 rounded-lg bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90";
const SECONDARY_BUTTON =
  "inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-foreground transition hover:border-primary/50";

function ModuleIcon({ slug }: { slug: string }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
      <ContentSectionIcon className="size-5" slug={slug} />
    </span>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
      {children}
    </h2>
  );
}

function ClosingBlock({ title }: { title: string }) {
  return (
    <section className="mt-16 space-y-6">
      <OwnerCallout
        body={`Register your hostel, get it verified, and run residents, rent, food and safety from the ${PLATFORM_NAME} app.`}
        title={title}
      />
      <SoftmatoCredit />
    </section>
  );
}

export function SoftwarePage({
  comparisons,
  modules,
  page,
  plans,
}: {
  comparisons: Array<{ href: string; name: string }>;
  modules: ResolvedModulePage[];
  page: ReturnType<typeof resolveSoftwarePage>;
  plans: PlanTier[];
}) {
  const [lead, ...moreIntro] = page.intro;

  return (
    <PublicShell>
      <SoftwareHero
        actions={
          <>
            <Link className={PRIMARY_BUTTON} href="/register-hostel">
              List your hostel
              <ArrowRight className="size-4" />
            </Link>
            <Link className={SECONDARY_BUTTON} href="/plans-pricing">
              See plans & pricing
            </Link>
            <GooglePlayBadge />
          </>
        }
        crumbs={
          <SeoCrumbs
            items={[
              { name: "Home", path: "/" },
              { name: "Hostel management software", path: "/hostel-management-software" },
            ]}
          />
        }
        headline={page.headline}
        subtitle={page.subtitle}
      />

      <div className="mx-auto w-full max-w-[1200px] px-4 pb-20 sm:px-6">
        {lead ? (
          <div className="sr-only">
            <p>{lead}</p>
            {moreIntro.map((paragraph) => (
              <p key={paragraph} lang={/[\u0900-\u097F]/.test(paragraph) ? "ne" : undefined}>
                {paragraph}
              </p>
            ))}
          </div>
        ) : null}

        <SoftwareFeatureExplorer />
        <SoftwareScaleBand />
        <RolesSection />
        <ModuleAtlas modules={modules} />

        {page.sections.length ? (
          <section className="mt-20 grid gap-4 md:grid-cols-2">
            {page.sections.map((section) => {
              const [first, ...rest] = section.body;

              return (
                <div
                  className="hp-card rounded-2xl border border-border bg-surface p-6"
                  key={section.title}
                >
                  <div className="flex items-center gap-3">
                    <ModuleIcon slug={section.icon} />
                    <h2 className="font-heading text-lg font-bold text-foreground">{section.title}</h2>
                  </div>
                  {first ? (
                    <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{first}</p>
                  ) : null}
                  {rest.length ? (
                    <MoreToggle>
                      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
                        {rest.map((paragraph) => (
                          <p key={paragraph}>{paragraph}</p>
                        ))}
                      </div>
                    </MoreToggle>
                  ) : null}
                </div>
              );
            })}
          </section>
        ) : null}

        <ExtrasSection />

        {page.steps.length ? (
          <section className="mt-20">
            <SectionTitle>Start in {page.steps.length} steps</SectionTitle>
            <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-5">
              {page.steps.map((step, index) => (
                <li className="relative" key={step.title}>
                  {index < page.steps.length - 1 ? (
                    <span
                      aria-hidden
                      className="absolute left-[3.25rem] right-[-1.25rem] top-[1.125rem] hidden items-center lg:flex"
                    >
                      <span className="hp-dash-h h-0.5 flex-1" />
                      <ArrowRight className="hp-nudge-x -ml-1 size-4 shrink-0 text-primary" />
                    </span>
                  ) : null}
                  <span className="flex size-10 items-center justify-center rounded-full bg-primary font-heading text-base font-bold text-primary-foreground">
                    {index + 1}
                  </span>
                  <h3 className="mt-3 font-heading text-base font-bold text-foreground">
                    {step.title}
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {plans.length ? (
          <section className="mt-20">
            <SectionTitle>Plans for every size of hostel</SectionTitle>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {plans.map((plan) => (
                <div
                  className={cn(
                    "hp-card rounded-2xl border bg-surface p-6",
                    plan.featured ? "border-primary shadow-md" : "border-border",
                  )}
                  key={plan.id}
                >
                  <h3 className="flex items-center gap-2 font-heading text-lg font-bold text-foreground">
                    {plan.featured ? <BadgeCheck className="size-5 text-primary" /> : null}
                    {plan.name}
                  </h3>
                  <p className="mt-4 font-heading text-3xl font-bold text-foreground">
                    {formatNpr(plan.monthly)}
                    <span className="text-sm font-medium text-muted-foreground"> / month</span>
                  </p>
                  <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                    <Users className="size-4 text-primary" />
                    {plan.maxResidents ? `Up to ${plan.maxResidents} residents` : "No resident limit"}
                  </p>
                </div>
              ))}
            </div>
            <Link
              className="mt-6 inline-flex items-center gap-1 text-sm font-bold text-primary"
              href="/plans-pricing"
            >
              Compare every plan
              <ArrowRight className="size-4" />
            </Link>
          </section>
        ) : null}

        <section className="mt-20">
          <SectionTitle>What each person in the hostel gets</SectionTitle>
          <div className="mt-5 flex flex-wrap gap-2">
            {ROLE_LINKS.map((role) => (
              <SeoChip href={`/for/${role.slug}`} key={role.slug} label={`For ${role.label.toLowerCase()}`} />
            ))}
          </div>
        </section>

        <WorkflowSection />

        <SeoFaq entries={page.faq} title="Questions hostel owners ask" />

        {comparisons.length ? (
          <section className="mt-20">
            <SectionTitle>Still on a register book or a spreadsheet?</SectionTitle>
            <div className="mt-5 flex flex-wrap gap-2">
              {comparisons.map((comparison) => (
                <SeoChip
                  href={comparison.href}
                  key={comparison.href}
                  label={`${PLATFORM_NAME} vs ${comparison.name}`}
                />
              ))}
            </div>
          </section>
        ) : null}


        <ClosingBlock title={`Ready to run your hostel on ${PLATFORM_NAME}?`} />
      </div>
    </PublicShell>
  );
}

export function FeaturesHubPage({
  description,
  modules,
  title,
}: {
  description: string;
  modules: ResolvedModulePage[];
  title: string;
}) {
  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-20 pt-8 sm:px-6">
        <SeoCrumbs
          items={[
            { name: "Home", path: "/" },
            { name: "Features", path: "/features" },
          ]}
        />

        <header className="max-w-3xl">
          <h1 className="font-heading text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            {title}
          </h1>
          <p className="sr-only">{description}</p>
        </header>

        <div className="mt-10 space-y-4">
          {modules.map((entry, moduleIndex) => (
            <AreaAccordion
              count={entry.services.length}
              defaultOpen={moduleIndex === 0}
              icon={<ModuleIcon slug={entry.module.icon} />}
              id={entry.slug}
              key={entry.slug}
              subtitle={entry.headline}
              title={entry.module.name}
            >
              <p className="mb-2 max-w-3xl text-base leading-relaxed text-muted-foreground">{entry.description}</p>
              {entry.intro.length ? (
                <div className="sr-only">
                  {entry.intro.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>
              ) : null}
              <FeatureList fallbackIcon={entry.module.icon} features={entry.services} />
            </AreaAccordion>
          ))}
        </div>

        <ClosingBlock title={`Every feature, one ${PLATFORM_NAME} account`} />
      </div>
    </PublicShell>
  );
}

/** What the top of a comparison plays: the thing people use now, emptying into the app. */
const OPENINGS = [
  {
    match: /excel|sheet/i,
    sheet: true,
    words:
      "One sheet for residents, one for rent, and a new column every month. Put them in the app once. From then on it sends the bills, adds up every payment and never breaks a formula.",
  },
  {
    match: /register|paper|notebook/i,
    sheet: false,
    words:
      "The book is at the desk, and only the person holding it can answer. Write it into the app once, and every name, bed and rupee is on your phone, on your warden's and on the resident's.",
  },
];

export function ComparisonPage({
  comparison,
  others,
}: {
  comparison: ResolvedComparison;
  others: Array<{ href: string; name: string }>;
}) {
  const opening = OPENINGS.find(({ match }) => match.test(comparison.name));
  // "HostelPalika vs" on the first line, what it is compared with on the second.
  const cut = comparison.title.indexOf(" vs ") + 3;
  const heading = <HomeHeading align="stack" as="h1" id="versus-title" lead={comparison.title.slice(0, cut)} tail={comparison.title.slice(cut).trim()} />;

  return (
    <PublicShell>
      <div className="home-type">
        <Arrivals />
        <div className="mx-auto w-full max-w-[1448px] px-4 pt-8 sm:px-6">
          <SeoCrumbs
            items={[
              { name: "Home", path: "/" },
              { name: "Hostel management software", path: "/hostel-management-software" },
              { name: comparison.title, path: `/vs/${comparison.slug}` },
            ]}
          />
        </div>

        {opening ? (
          <div className="-mt-16">
            <RegisterToApp heading={heading} labelledBy="versus-title" sheet={opening.sheet} words={opening.words} />
          </div>
        ) : (
          <div className="home-screen mx-auto w-full max-w-[1448px] !min-h-0 px-4 sm:px-6">{heading}</div>
        )}
        <div className="sr-only">
          {comparison.intro.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[1200px] px-4 pb-20 sm:px-6">
        {comparison.rows.length ? (
          <section aria-label="Job by job" className="mt-10">
            <div aria-hidden className="hidden grid-cols-[13rem_1fr_1fr] gap-5 pb-3 text-sm font-bold sm:grid">
              <span />
              <span className="px-5 text-muted-foreground">{comparison.name}</span>
              <span className="px-5 text-primary">{PLATFORM_NAME}</span>
            </div>
            <ul className="space-y-3">
              {comparison.rows.map((row) => (
                <li className="versus-row grid gap-3 sm:grid-cols-[13rem_1fr_1fr] sm:gap-5" key={row.label}>
                  <h2 className="self-center font-heading text-lg font-bold leading-snug text-foreground">{row.label}</h2>
                  <p className="versus-them flex gap-3 rounded-2xl border border-border p-5 text-base leading-relaxed text-muted-foreground">
                    <X aria-hidden className="mt-1 size-4 shrink-0" />
                    <span>
                      <span className="sr-only">{comparison.name}: </span>
                      {row.them}
                    </span>
                  </p>
                  <p className="versus-us flex gap-3 rounded-2xl bg-muted p-5 text-base font-medium leading-relaxed text-foreground">
                    <Check aria-hidden className="mt-1 size-4 shrink-0 text-primary" />
                    <span>
                      <span className="sr-only">{PLATFORM_NAME}: </span>
                      {row.us}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {comparison.stayWith.length ? (
          <section className="mt-8">
            <ToggleCard title={`When ${comparison.name} may still be enough`}>
              <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                {comparison.stayWith.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </ToggleCard>
          </section>
        ) : null}

        <SeoFaq entries={comparison.faq} title="Questions" />

        <section className="mt-16 flex flex-wrap items-center gap-2">
          <Link className={SECONDARY_BUTTON} href="/hostel-management-software">
            See the {PLATFORM_NAME} hostel management system
          </Link>
          {others.map((other) => (
            <SeoChip href={other.href} key={other.href} label={`${PLATFORM_NAME} vs ${other.name}`} />
          ))}
        </section>

        <ClosingBlock title={`Move your hostel to ${PLATFORM_NAME}`} />
      </div>
    </PublicShell>
  );
}
