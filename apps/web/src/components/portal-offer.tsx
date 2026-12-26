"use client";

import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { ExternalLink, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { usePortalResource } from "@/lib/portal-query";
import { isClientPage } from "@/lib/route-access";
import type { BrandAnswer } from "@hostel/shared/brand/client-brand";
import { openTheirs } from "@hostel/shared/brand/move";

const DISMISSED = "portal-offer";
const never = () => () => {};

function useOwnPortal() {
  const pathname = usePathname();
  const { data } = usePortalResource<BrandAnswer>("/api/v1/public/brand?mine=1");
  // The same page there. A workspace can be of another hostel of theirs, so staff get their own hostel's.
  const next = isClientPage(pathname) ? pathname.replace(/^\/[^/]+\/admin(?=\/|$)/, "/hostel-admin") : null;

  return { brand: data?.brand, host: data?.brand?.host, next, state: data?.state };
}

/** The same way, in the account menu: always there. */
export function OwnPortalItem({ className }: { className: string }) {
  const { brand, host, next } = useOwnPortal();

  if (!brand || !host) return null;

  return (
    <button className={className} onClick={() => openTheirs(host, { next })} type="button">
      <ExternalLink aria-hidden className="size-4" /> <span className="truncate">Open {brand.name}</span>
    </button>
  );
}

/**
 * On our site, for somebody whose hostel has a portal of its own (docs/NATIVE_BRANDING.md G3):
 * a way there, still signed in. Closed once, it stays closed in this browser, unless it was
 * only a test then. The way there stays in the account menu.
 */
export function PortalOffer() {
  const { brand, host, next, state } = useOwnPortal();
  const dismissed = useSyncExternalStore(never, () => localStorage.getItem(DISMISSED), () => null);
  const [closed, setClosed] = useState(false);
  const answered = [host, state].join();

  if (!brand || !host || closed || dismissed === answered) return null;

  return (
    <section className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm">
      {brand.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the client's own file
        <img alt="" className="h-9 w-auto max-w-[96px] shrink-0 object-contain" src={brand.logoUrl} />
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-foreground">Your hostel has its own portal</p>
        <p className="text-xs text-muted-foreground">Use it for a better experience.</p>
      </div>
      <Button onClick={() => openTheirs(host, { next })} size="sm" type="button">
        Open
      </Button>
      <button
        aria-label="Close"
        className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
        onClick={() => {
          localStorage.setItem(DISMISSED, answered);
          setClosed(true);
        }}
        type="button"
      >
        <X className="size-4" />
      </button>
    </section>
  );
}
