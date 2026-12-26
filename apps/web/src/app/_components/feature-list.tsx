"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ArrowRight, ChevronDown } from "@/components/icons";
import { Collapse } from "@/components/smooth-collapse";
import { apiUrl } from "@/lib/api-url";
import type { ResolvedModulePage } from "@/lib/seo-config";
import { cn } from "@/lib/utils";

import { ServiceIcon } from "./service-icon";

type Feature = ResolvedModulePage["services"][number];

/**
 * The features of one area. A feature has no page of its own: pressing it explains it
 * here, and `/features#<slug>` arrives with it open. The words are the service's own
 * (Platform → Website Config → Plans & Pricing) and stay in the HTML while closed.
 */
export function FeatureList({ fallbackIcon, features }: { fallbackIcon: string; features: Feature[] }) {
  const half = Math.ceil(features.length / 2);

  return (
    <div className="grid items-start gap-x-10 lg:grid-cols-2">
      {/* Two lists, so opening one feature never moves the ones beside it. */}
      {[features.slice(0, half), features.slice(half)].map((side, index) => (
        <ul className={cn("divide-y divide-border", index === 1 && "border-t border-border lg:border-t-0")} key={index}>
          {side.map((feature) => (
            <FeatureRow fallbackIcon={fallbackIcon} feature={feature} key={feature.slug} />
          ))}
        </ul>
      ))}
    </div>
  );
}

function FeatureRow({ fallbackIcon, feature }: { fallbackIcon: string; feature: Feature }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const arrive = () => {
      if (decodeURIComponent(location.hash.slice(1)) !== feature.slug) return;
      setOpen(true);
      // After the area around it has opened too.
      setTimeout(() => row.current?.scrollIntoView({ block: "start" }), 340);
    };
    arrive();
    window.addEventListener("hashchange", arrive);
    return () => window.removeEventListener("hashchange", arrive);
  }, [feature.slug]);

  const parts: Array<[string, string[]]> = [
    ["What it is", feature.what],
    ["How it works", feature.how],
    ["Why it is made this way", feature.why],
  ];

  return (
    <li className="scroll-mt-28" id={feature.slug} ref={row}>
      <h3>
        <button
          aria-expanded={open}
          className="group flex w-full cursor-pointer items-center gap-3.5 py-4 text-left"
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          <span
            className={cn(
              "flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors",
              open ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary",
            )}
          >
            <ServiceIcon className="size-5" fallbackSlug={fallbackIcon} slug={feature.slug} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-heading text-base font-bold text-foreground transition-colors group-hover:text-primary">
              {feature.name}
            </span>
            <span className="mt-0.5 block text-sm font-normal leading-relaxed text-muted-foreground">{feature.blurb}</span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn("size-5 shrink-0 text-primary transition-transform duration-300", open && "rotate-180")}
          />
        </button>
      </h3>
      <Collapse open={open}>
        <div className="mb-5 space-y-5 rounded-2xl bg-muted p-5 sm:ml-[3.625rem]">
          {feature.demo.webAssetId ? (
            <video
              className="aspect-video w-full rounded-xl bg-black"
              controls
              playsInline
              preload="none"
              src={apiUrl(`/api/v1/files/${feature.demo.webAssetId}/url`)}
            />
          ) : null}
          {parts.map(([title, body]) =>
            body.length ? (
              <div key={title}>
                <p className="text-sm font-bold text-foreground">{title}</p>
                {body.map((paragraph) => (
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground" key={paragraph}>
                    {paragraph}
                  </p>
                ))}
              </div>
            ) : null,
          )}
          <dl className="flex flex-wrap gap-x-8 gap-y-2 border-t border-border pt-4 text-sm">
            {feature.audience.length ? <Fact label="Used by">{feature.audience.join(", ")}</Fact> : null}
            {feature.plan ? <Fact label="Starts on">{feature.plan.name} plan</Fact> : null}
          </dl>
          {feature.slug === "public-page-branding" ? (
            <Link className="inline-flex items-center gap-1 text-sm font-bold text-primary hover:underline" href="/native-branding">
              Want your own app too? See Native Branding <ArrowRight aria-hidden className="size-4" />
            </Link>
          ) : null}
        </div>
      </Collapse>
    </li>
  );
}

function Fact({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold text-foreground">{children}</dd>
    </div>
  );
}
