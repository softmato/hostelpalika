import { ArrowRight } from "@/components/icons";
import Link from "next/link";

import {
  PLATFORM_NAME,
  PLATFORM_VENDOR,
  PLATFORM_VENDOR_URL,
} from "@hostel/shared/brand/brand";

import { FaqAccordion, MoreToggle } from "@/components/smooth-collapse";
import { FAQ_LIMIT } from "@/lib/json-ld";
import { cn } from "@/lib/utils";

import { StarsCtaCard } from "./stars-cta-card";

/**
 * The pieces the search landing pages share — location pages, the software
 * page, feature pages, comparisons. Server components, so everything they draw
 * is in the first response.
 */

export function SeoChip({
  active = false,
  count,
  href,
  label,
}: {
  active?: boolean;
  count?: number;
  href: string;
  label: string;
}) {
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-surface text-foreground hover:border-primary/50 hover:text-primary",
      )}
      href={href}
    >
      {label}
      {count !== undefined ? (
        <span
          className={cn(
            "text-xs font-bold",
            active ? "text-primary-foreground/80" : "text-muted-foreground",
          )}
        >
          {count}
        </span>
      ) : null}
    </Link>
  );
}

export function SeoCrumbs({
  className,
  items,
}: {
  className?: string;
  items: Array<{ name: string; path: string }>;
}) {
  return (
    <nav
      aria-label="Breadcrumb"
      className={cn(
        "mb-8 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-muted-foreground",
        className,
      )}
    >
      {items.map((crumb, index) => (
        <span className="flex items-center gap-2" key={crumb.path}>
          {index > 0 ? (
            <span aria-hidden className="text-muted-foreground/40">
              /
            </span>
          ) : null}
          {index === items.length - 1 ? (
            <span className="font-bold text-foreground">{crumb.name}</span>
          ) : (
            <Link className="transition hover:text-primary" href={crumb.path}>
              {crumb.name}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

/** Visible FAQ — the same entries a page's FAQPage record states. */
export function SeoFaq({
  entries,
  title,
}: {
  entries: Array<{ answer: string; question: string }>;
  title: string;
}) {
  entries = entries.slice(0, FAQ_LIMIT);

  if (entries.length === 0) {
    return null;
  }

  return (
    <section className="mt-16">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-center font-heading text-2xl font-bold text-foreground">{title}</h2>
        <FaqAccordion entries={entries} />
      </div>
    </section>
  );
}

/** A plain table of facts. Scrolls inside itself on a phone; the first column names the row. */
/**
 * What a page is about, in plain sight: one short paragraph, the rest behind
 * "Read more". Text written for search engines never goes in `sr-only`: Google
 * calls that hidden text, and it can cost a page its place.
 */
export function PageIntro({ className, paragraphs }: { className?: string; paragraphs: string[] }) {
  const [first, ...rest] = paragraphs;

  if (!first) return null;

  return (
    <div className={cn("mt-4 max-w-3xl leading-relaxed text-muted-foreground", className)}>
      <p>{first}</p>
      {rest.length ? (
        <MoreToggle>
          <div className="space-y-3">
            {rest.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </MoreToggle>
      ) : null}
    </div>
  );
}

export function FactTable({
  className,
  head,
  rows,
}: {
  className?: string;
  head: string[];
  rows: string[][];
}) {
  return (
    <div className={cn("overflow-x-auto rounded-2xl border border-border bg-surface", className)}>
      <table className="w-full text-left text-sm">
        <thead className="bg-primary/5 text-foreground">
          <tr>
            {head.map((cell) => (
              <th className="px-4 py-3 font-heading font-bold" key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(([first, ...rest]) => (
            <tr key={first}>
              <th className="px-4 py-3 align-top font-semibold text-foreground" scope="row">
                {first}
              </th>
              {rest.map((cell, index) => (
                <td className="px-4 py-3 align-top leading-relaxed text-muted-foreground" key={head[index + 1]}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OwnerCallout({ body, title }: { body: string; title: string }) {
  return (
    <StarsCtaCard contentClassName="p-6 text-white sm:p-8">
      <h2 className="font-heading text-xl font-bold">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-emerald-50/90">{body}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link
          className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-bold text-primary transition hover:bg-emerald-50"
          href="/register-hostel"
        >
          List your hostel
          <ArrowRight className="size-4" />
        </Link>
        <Link
          className="inline-flex items-center rounded-lg border border-white/50 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
          href="/plans-pricing"
        >
          See plans & pricing
        </Link>
      </div>
    </StarsCtaCard>
  );
}

/**
 * "HostelPalika is a product of Softmato", linking to its site. Words only: with
 * the logo here, Google's AI answer showed Softmato's logo as the product's picture.
 */
export function SoftmatoCredit({ className }: { className?: string }) {
  return (
    <a
      className={cn(
        "inline-flex items-center gap-3 rounded-xl border border-border bg-white px-4 py-2.5 text-sm font-semibold text-neutral-600 transition hover:border-primary/50",
        className,
      )}
      href={PLATFORM_VENDOR_URL}
      rel="noopener"
      target="_blank"
    >
      {PLATFORM_NAME} is a product of {PLATFORM_VENDOR}
    </a>
  );
}
