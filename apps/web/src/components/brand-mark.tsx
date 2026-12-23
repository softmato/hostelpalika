"use client";

import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import Image from "next/image";
import Link from "next/link";

import { useClientBrand, useSiteConfig } from "@/components/site-config-provider";
import { cn } from "@/lib/utils";

/** The HostelPalika wait: the HP mark in a spinning ring (Google sign-in style). */
export function BrandSpinner({ className }: { className?: string }) {
  return (
    <div className={cn("relative flex size-20 items-center justify-center rounded-2xl bg-brand-teal/10", className)}>
      <BrandMark adaptive className="h-8 animate-pulse" />
      <div className="absolute -inset-2.5 animate-spin rounded-3xl border-2 border-brand-teal/20 border-t-brand-teal [animation-duration:1.1s]" />
    </div>
  );
}

/** Our one line on a client's own address (docs/NATIVE_BRANDING.md §1, rule 5). */
export function PlatformCredit({ className }: { className?: string }) {
  return (
    <a className={cn("text-xs text-muted-foreground hover:underline", className)} href={PLATFORM_SITE_URL} rel="noopener" target="_blank">
      Powered by {PLATFORM_NAME}
    </a>
  );
}

/** A page's header on a client's own address: their logo and name, leading to their login. */
export function ClientHeader() {
  const name = useSiteConfig().identity.siteName;

  return (
    <header className="flex h-16 items-center border-b border-border px-4 md:px-8">
      <Link className="flex items-center gap-2 font-heading text-lg font-extrabold tracking-tight text-foreground" href="/login">
        <BrandMark adaptive className="h-7" />
        {name}
      </Link>
    </header>
  );
}

/**
 * The HP mark. Height comes from `className`; width follows the art.
 *
 * `adaptive` swaps in the white-H variant under `.dark` — only for surfaces that
 * follow the theme. The hard-coded light screens (auth, activation) leave it off,
 * or a dark-mode visitor would get a white H on a white page.
 *
 * On a client's own address it is their logo. `data-platform-mark` is what `globals.css`
 * hides there until the page is awake.
 */
export function BrandMark({ adaptive = false, className }: { adaptive?: boolean; className?: string }) {
  const size = cn("h-7 w-auto shrink-0", className);
  const client = useClientBrand();

  if (client) {
    return client.logoUrl ? <img alt="" className={cn(size, "max-w-[96px] object-contain")} src={client.logoUrl} /> : null;
  }

  return (
    <>
      <Image
        alt={PLATFORM_NAME}
        className={cn(size, adaptive && "dark:hidden")}
        data-platform-mark
        height={571}
        priority
        src="/brand/hostelpalika-mark.png"
        width={892}
      />
      {adaptive ? (
        <Image
          alt=""
          aria-hidden
          className={cn(size, "hidden dark:block")}
          data-platform-mark
          height={571}
          src="/brand/hostelpalika-mark-light.png"
          width={892}
        />
      ) : null}
    </>
  );
}

/*
 * Column ranges of `hostelpalika-wordmark.png` (1614×229, transparent), measured
 * from the art: the H, the "ostel" after it, the P, and the "alika" after that.
 * Re-measure if the file is ever replaced.
 */
const WORDMARK = { height: 229, width: 1614 };
const WORDMARK_SEGMENTS = [
  { collapses: false, from: 0, ink: "dark", to: 186 },
  { collapses: true, from: 186, ink: "dark", to: 830 },
  { collapses: false, from: 830, ink: "brand", to: 1014 },
  { collapses: true, from: 1014, ink: "brand", to: WORDMARK.width },
] as const;

/**
 * The full "HostelPalika" wordmark that folds into the HP mark.
 *
 * Cut into four windows onto the one image. Folding shrinks "ostel" and
 * "alika" to nothing from their right edge, so the H and the P slide together
 * and what is left reads as the mark — the way Anthropic's wordmark folds into
 * its symbol as the page moves. Always follows the theme: the black half is
 * inverted under `.dark`, the green half is left alone.
 */
export function BrandWordmark({
  className,
  folded = false,
  height = 24,
}: {
  className?: string;
  folded?: boolean;
  /** Rendered height in px; widths follow the art. */
  height?: number;
}) {
  const scale = height / WORDMARK.height;

  return (
    <span
      aria-label={PLATFORM_NAME}
      className={cn("inline-flex shrink-0 items-stretch", className)}
      role="img"
      // Holds the unfolded width even while folded, so the fold plays inside
      // its own box and nothing laid out beside it moves.
      style={{ height, width: WORDMARK.width * scale }}
    >
      {WORDMARK_SEGMENTS.map((segment) => {
        const width = (segment.to - segment.from) * scale;
        const hidden = segment.collapses && folded;

        return (
          <span
            aria-hidden
            className={cn(
              "block h-full bg-no-repeat transition-[width,opacity] duration-500 ease-[cubic-bezier(0.65,0,0.35,1)] motion-reduce:transition-none",
              segment.ink === "dark" && "dark:invert",
            )}
            key={segment.from}
            style={{
              backgroundImage: "url(/brand/hostelpalika-wordmark.webp)",
              backgroundPosition: `${-segment.from * scale}px 0`,
              backgroundSize: `${WORDMARK.width * scale}px ${height}px`,
              opacity: hidden ? 0 : 1,
              width: hidden ? 0 : width,
            }}
          />
        );
      })}
    </span>
  );
}
