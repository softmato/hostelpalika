"use client";

import Link from "next/link";

import { Laptop, Phone, SAMPLE_LOOK, shadesOf } from "@/app/_components/native-screen";
import { Silk } from "@/app/_components/native-showcase";
import { Glyph } from "@/components/glyph";
import { ArrowRight, ArrowUpRight, Smartphone } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** From Custom Branding to the page about a hostel's own app. */
export function NativeBrandingLink({ className }: { className?: string }) {
  return (
    <Link
      className={cn("group flex items-center gap-4 rounded-2xl border border-border bg-card p-5 transition hover:border-brand-teal/50", className)}
      href="/native-branding"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-teal-soft text-brand-teal">
        <Smartphone className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Native Branding</span>
        <span className="block text-[13.5px] text-muted-foreground">Your own portal, app and mail, in your name. Take only what you need.</span>
      </span>
      <ArrowUpRight className="size-5 shrink-0 text-muted-foreground transition group-hover:text-brand-teal" />
    </Link>
  );
}

/** The same page, shown off: on Pricing with what it costs, and on Register Hostel. */
export function NativeBrandingHighlight({ className, price }: { className?: string; price?: string }) {
  return (
    <section
      aria-labelledby="native-branding-title"
      className={cn("relative isolate grid scroll-mt-24 overflow-clip rounded-3xl text-white md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]", className)}
      id="native-branding"
      style={{ background: shadesOf(SAMPLE_LOOK).deep }}
    >
      <Silk look={SAMPLE_LOOK} />
      <div className="grid content-center justify-items-start p-6 sm:p-10">
        <p className="flex items-center gap-1.5 text-[14.5px] font-semibold">
          <Glyph className="size-5 text-crown" name="crown" variant="solid" />
          Native Branding
        </p>
        <h2 className="mt-3 font-heading text-2xl font-bold tracking-tight text-balance sm:text-3xl" id="native-branding-title">
          Your hostel&apos;s own portal and app
        </h2>
        <p className="mt-2 text-base">With your name, logo and colour. Take only what you need.</p>
        {price ? <p className="mt-4 text-[15px] font-semibold tabular-nums">{price}</p> : null}
        <Button asChild className="mt-6 h-11 bg-white px-5 text-neutral-900 hover:bg-white/90">
          <Link href="/native-branding">
            See it with your name <ArrowRight className="size-4" />
          </Link>
        </Button>
      </div>
      <div className="relative h-56 sm:h-72 md:h-auto md:min-h-80">
        <Laptop alt="A hostel's own portal on a laptop" className="absolute top-8 left-[9%] w-[88%] sm:top-10" id="admin-laptop" look={SAMPLE_LOOK} sizes="(min-width: 768px) 520px, 82vw" />
        <Phone alt="The hostel's own app on a phone" className="absolute top-20 right-[6%] w-[24%] sm:top-24" id="resident-phone" look={SAMPLE_LOOK} sizes="150px" />
      </div>
    </section>
  );
}
