"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ArrowRight, Check } from "@/components/icons";
import OptionWheel from "@/components/react-bits/option-wheel";
import { SOFTWARE_FEATURES } from "@/lib/software-features";
import { cn } from "@/lib/utils";

const LABELS = SOFTWARE_FEATURES.map((feature) => feature.label);

/**
 * Every feature, explained in plain words. The panels sit one under another in
 * a scroll box that snaps to each; the one crossing the box's middle is active,
 * and on a wide screen an OptionWheel beside it turns to its name — the wheel
 * only shows, it takes no input. On a phone a row of chips jumps to a panel.
 * Every panel is in the HTML, so search engines and LLMs read all of them.
 */
export function SoftwareFeatureExplorer() {
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    // A one-pixel line across the middle of the box: whichever panel crosses it is the active one.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.index));
        }
      },
      { root: box, rootMargin: "-50% 0px -50% 0px" },
    );
    for (const panel of box.querySelectorAll("article")) observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  function jumpTo(index: number) {
    const panel = boxRef.current?.querySelectorAll("article")[index];
    if (panel && boxRef.current) boxRef.current.scrollTo({ behavior: "smooth", top: panel.offsetTop });
  }

  return (
    <section aria-labelledby="features-explained-title" className="mt-20 scroll-mt-24" id="features-explained">
      <p className="text-sm font-semibold text-primary">Explained simply</p>
      <h2
        className="mt-1 font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
        id="features-explained-title"
      >
        What the software does for your hostel
      </h2>

      <div className="mt-8 overflow-hidden rounded-3xl border border-border bg-surface lg:grid lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.7fr)]">
        <div aria-hidden className="pointer-events-none relative hidden h-[600px] lg:block" inert>
          <OptionWheel
            activeColor="var(--primary)"
            ariaLabel="Features"
            blur={1.2}
            captureWheel={false}
            curve={1}
            defaultSelected={0}
            draggable={false}
            fade={0.16}
            fontSize={1.7}
            inset={36}
            items={LABELS}
            selected={active}
            spacing={1.75}
            textColor="var(--muted-foreground)"
            tilt={7}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-surface to-transparent"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-surface to-transparent"
          />
        </div>

        <div className="flex snap-x gap-2 overflow-x-auto border-b border-border p-3 lg:hidden">
          {SOFTWARE_FEATURES.map((feature, index) => (
            <button
              aria-pressed={index === active}
              className={cn(
                "shrink-0 snap-start rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
                index === active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-foreground",
              )}
              key={feature.key}
              onClick={() => jumpTo(index)}
              type="button"
            >
              {feature.label}
            </button>
          ))}
        </div>

        <div
          aria-label="Features, one after another"
          className="relative h-[560px] snap-y snap-mandatory overflow-y-auto overscroll-auto lg:h-[600px]"
          ref={boxRef}
          role="region"
          tabIndex={0}
        >
          {SOFTWARE_FEATURES.map((feature, index) => (
            <article
              className={cn(
                "min-h-full snap-start p-5 transition-opacity duration-500 sm:p-8 lg:p-10",
                index === active ? "opacity-100" : "opacity-30",
              )}
              data-index={index}
              key={feature.key}
            >
              <Image
                alt={feature.alt}
                className="mx-auto h-auto max-h-[300px] w-auto max-w-full object-contain"
                height={1024}
                sizes="(min-width: 1024px) 560px, 100vw"
                src={feature.image}
                width={1536}
              />
              <p className="mt-4 text-xs font-bold uppercase tracking-wide text-primary">{feature.label}</p>
              <h3 className="mt-1 font-heading text-xl font-bold text-foreground sm:text-2xl">{feature.title}</h3>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                {feature.body}
              </p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-3">
                {feature.points.map((point) => (
                  <li
                    className="flex items-start gap-2 rounded-xl bg-primary/5 p-3 text-sm font-medium text-foreground"
                    key={point}
                  >
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                    {point}
                  </li>
                ))}
              </ul>
              <Link
                className="mt-5 inline-flex items-center gap-1 text-sm font-bold text-primary"
                href={feature.href}
              >
                More about {feature.label.toLowerCase()}
                <ArrowRight className="size-4" />
              </Link>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
