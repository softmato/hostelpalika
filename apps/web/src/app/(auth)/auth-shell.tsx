"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { BrandMark, PlatformCredit } from "@/components/brand-mark";
import { useClientBrand, useSiteConfig } from "@/components/site-config-provider";
import type { ClientBrand } from "@/lib/client-brand";

import { AuthWall } from "./auth-wall";

type AuthShellProps = {
  children: ReactNode;
  /** Replaces the default "Don't have an account?" / "Already have an account?" line. */
  footer?: ReactNode;
  mode: "login" | "signup";
};

/**
 * Wordmark for the owner-configured site name. The first word stays ink and the
 * remainder picks up the brand green, which reproduces the original
 * "Hostel/Hub" lockup for any two-part name and degrades to plain ink for a
 * single word.
 */
function SiteWordmark() {
  const siteName = useSiteConfig().identity.siteName;
  const [head, ...rest] = siteName.split(" ");

  return (
    <Link className="flex items-center gap-2 transition hover:opacity-80" href="/">
      <BrandMark className="h-[22px]" />
      <span className="font-heading text-[19px] font-extrabold tracking-tight text-[#0F172A]">
        {head}
        {rest.length ? <span className="text-[color:var(--t,#0A8A4B)]"> {rest.join(" ")}</span> : null}
      </span>
    </Link>
  );
}

/** On a client's own address the wall is theirs: their colour, their name. Our pictures show our app. */
function ClientPanel({ brand }: { brand: ClientBrand }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-[var(--t,#20252b)] px-12 text-center text-white">
      {brand.logoUrl ? (
        <span className="rounded-3xl bg-white p-5">
          <img alt="" className="h-20 w-auto max-w-[280px] object-contain" src={brand.logoUrl} />
        </span>
      ) : null}
      <p className="font-heading text-3xl font-extrabold tracking-tight">{brand.name}</p>
    </div>
  );
}

/**
 * Two-column auth frame: the platform's own screens gliding past on
 * the left (no copy over them), and a single narrow centred column on the right
 * that holds nothing but the form. The form column is deliberately the only
 * place with controls.
 */
export function AuthShell({ children, footer, mode }: AuthShellProps) {
  // The panel is hidden below `lg`, so the wall and its pictures only exist where they can be seen.
  const [showWall, setShowWall] = useState(false);
  const client = useClientBrand();
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const sync = () => setShowWall(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const defaultFooter =
    mode === "login" ? (
      <>
        Don&apos;t have an account?{" "}
        <Link className="font-semibold text-[color:var(--t,#0A8A4B)] hover:underline" href="/signup">
          Sign up
        </Link>
      </>
    ) : (
      <>
        Already have an account?{" "}
        <Link className="font-semibold text-[color:var(--t,#0A8A4B)] hover:underline" href="/login">
          Log in
        </Link>
      </>
    );

  return (
    <main className="flex h-dvh w-full bg-white">
      {/* ────── LEFT: the wall of screens, no words ────── */}
      <section
        aria-hidden
        className="relative hidden w-[58%] shrink-0 overflow-hidden bg-white lg:block"
      >
        {client ? (
          <ClientPanel brand={client} />
        ) : showWall ? (
          <AuthWall />
        ) : null}
      </section>

      {/* ────── RIGHT: the form, and only the form ────── */}
      <section className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-8 lg:px-10">
        <div className="flex justify-center">
          <SiteWordmark />
        </div>

        <div className="flex flex-1 items-center justify-center py-6 sm:py-10">
          <div className="w-full max-w-[400px]">{children}</div>
        </div>

        <div className="text-center text-[13px] text-slate-500">
          {/* A client's people get their accounts from the hostel: nowhere to sign up. */}
          {footer ?? (client ? null : defaultFooter)}
          {client ? <PlatformCredit className="mt-4 block" /> : null}
        </div>
      </section>
    </main>
  );
}
