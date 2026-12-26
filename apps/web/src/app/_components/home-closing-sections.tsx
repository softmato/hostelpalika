"use client";

import { SALES_EMAIL } from "@hostel/shared/brand/brand";
import { mix } from "@hostel/shared/brand/themes";
import Link from "next/link";
import type { CSSProperties } from "react";

import { ArrowRight, BookOpen, Check, Mail, Phone } from "@/components/icons";
import { FrostGradient } from "@/components/react-bits/frost-gradient";
import { WhenNear } from "@/components/react-bits/when-near";
import { useSiteConfig } from "@/components/site-config-provider";
import { FaqAccordion } from "@/components/smooth-collapse";
import { cn } from "@/lib/utils";

import { HomeHeading } from "./home-heading";
import { HOME_LOOK, HomePhone } from "./home-shots";
import { shadesOf } from "./native-screen";
import { HOME_FAQ } from "./public-home-content";

export type HomeGuide = { slug: string; title: string };

/** The questions on the right; on the left a person to ask, and what to read. */
export function HomeQuestions({ guides }: { guides: HomeGuide[] }) {
  const { identity } = useSiteConfig();
  const ways = [
    { Icon: Phone, href: `tel:${identity.supportPhone.replace(/\s/g, "")}`, label: "Call us", value: identity.supportPhone },
    { Icon: Mail, href: `mailto:${SALES_EMAIL}`, label: "Write to us", value: SALES_EMAIL },
  ].filter(({ value }) => value);

  return (
    <section aria-labelledby="home-questions-title" className="home-screen py-16">
      <div className="mx-auto grid w-full max-w-[1448px] gap-10 px-4 sm:px-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-14">
        <div>
          <HomeHeading align="stack" id="home-questions-title" lead="Questions" tail="hostel owners ask." />

          <div className="home-rise mt-8 rounded-[2rem] bg-muted p-5 sm:p-6" style={{ "--i": 1 } as CSSProperties}>
            <h3 className="type-card font-heading font-bold text-foreground">Not in the list? Ask us.</h3>
            <p className="type-body mt-2 text-muted-foreground">Tell us how your hostel runs today, in Nepali or English.</p>
            <ul className="mt-5 grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(15.5rem,1fr))]">
              {ways.map(({ Icon, href, label, value }) => (
                <li key={label}>
                  <a
                    className="group flex h-full items-center gap-2.5 rounded-2xl bg-background p-3 transition active:scale-[0.98] hover:shadow-[0_16px_32px_-20px_rgba(0,0,0,0.35)]"
                    href={href}
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-teal/10 text-brand-teal transition-colors group-hover:bg-brand-teal group-hover:text-white">
                      <Icon aria-hidden className="size-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="type-note block text-muted-foreground">{label}</span>
                      <span className="type-note block font-bold [overflow-wrap:anywhere] text-foreground">{value}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {guides.length ? (
            <div className="home-rise mt-8" style={{ "--i": 2 } as CSSProperties}>
              <h3 className="type-card font-heading font-bold text-foreground">Free guides to read first</h3>
              <ul className="mt-2 divide-y divide-border">
                {guides.map((guide) => (
                  <li key={guide.slug}>
                    <Link
                      className="group flex items-center gap-3.5 type-body py-3.5 font-semibold text-foreground transition-colors hover:text-brand-teal"
                      href={`/blog/${guide.slug}`}
                    >
                      <BookOpen aria-hidden className="size-5 shrink-0 text-brand-teal" />
                      <span className="flex-1">{guide.title}</span>
                      <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-1 group-hover:text-brand-teal" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="home-row" style={{ "--i": 1 } as CSSProperties}>
          <FaqAccordion entries={HOME_FAQ} />
        </div>
      </div>
    </section>
  );
}

const PHONE = "absolute w-[clamp(135px,15vw,225px)] drop-shadow-2xl";

/** The last invitation: the frosted card of the Native Branding page, with the app rising out of its light. */
export function HomeClosing() {
  const { accent, deep } = shadesOf(HOME_LOOK);

  return (
    <section aria-labelledby="home-closing-title" className="home-screen py-16">
      <div className="mx-auto w-full max-w-[1448px] px-4 sm:px-6">
        <div
          className="home-unveil relative isolate grid overflow-clip rounded-[2rem] text-white lg:h-[clamp(480px,74svh,680px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]"
          style={{ background: mix(deep, "#000000", 0.6) }}
        >
          <WhenNear className="absolute inset-0 -z-10">
            <FrostGradient angle={180} color={accent} spread={0.2} />
          </WhenNear>

          <div className="p-7 sm:p-10 lg:p-14">
            <h2 className="type-title font-heading font-extrabold" id="home-closing-title">
              Let next month’s rent take care of itself.
            </h2>
            <p className="type-lead mt-4 max-w-md text-white/85">
              Start on a free trial and try it with your own rooms. A small hostel can stay on the Free plan after that.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-white px-6 text-base font-bold text-neutral-900 transition hover:bg-white/90 active:scale-[0.97]"
                href="/register-hostel"
              >
                Register your hostel <ArrowRight aria-hidden className="size-5" />
              </Link>
              <Link
                className="inline-flex min-h-12 items-center rounded-lg px-6 text-base font-bold text-white ring-1 ring-inset ring-white/45 transition hover:bg-white/10 active:scale-[0.97]"
                href="/contact"
              >
                Talk to us
              </Link>
            </div>
          </div>

          <div className="home-lift relative h-[340px] lg:h-auto">
            <HomePhone alt="Who has paid this month and who still owes" className={cn(PHONE, "left-[3%] top-[36%] -rotate-3")} shot="dues" />
            <HomePhone alt="A payment that went through online" className={cn(PHONE, "right-[4%] top-[44%] rotate-3")} shot="paid" />
            <HomePhone alt="The hostel’s statement, with a running balance" className={cn(PHONE, "left-1/2 top-[13%] w-[clamp(165px,17vw,260px)] -translate-x-1/2")} shot="statement" />
            <div className="absolute right-[4%] top-[17%] hidden items-center gap-3 rounded-2xl bg-white p-3 pr-4 text-neutral-900 shadow-2xl sm:flex">
              <span className="flex size-10 items-center justify-center rounded-xl bg-brand-teal text-white">
                <Check aria-hidden className="size-5" />
              </span>
              <span>
                <span className="block text-sm font-bold">NPR 11,000 received</span>
                <span className="block text-sm text-neutral-600">Room 103 paid online</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
