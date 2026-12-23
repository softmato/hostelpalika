"use client";

import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { usePortalResource } from "@/lib/portal-query";
import { isClientPage } from "@/lib/route-access";
import type { BrandAnswer } from "@hostel/shared/brand/client-brand";
import { openTheirs } from "@hostel/shared/brand/move";

const DISMISSED = "portal-offer";
const never = () => () => {};

/**
 * On our site, for somebody whose hostel has a portal of its own (docs/NATIVE_BRANDING.md G3):
 * a way there, still signed in. Closed once, it stays closed in this browser.
 */
export function PortalOffer() {
  const pathname = usePathname();
  const { data } = usePortalResource<BrandAnswer>("/api/v1/public/brand?mine=1");
  const dismissed = useSyncExternalStore(never, () => localStorage.getItem(DISMISSED), () => null);
  const [closed, setClosed] = useState(false);
  const brand = data?.brand;
  const host = brand?.host;
  // The same page there. A workspace can be of another hostel of theirs, so staff get their own hostel's.
  const next = isClientPage(pathname) ? pathname.replace(/^\/[^/]+\/admin(?=\/|$)/, "/hostel-admin") : null;

  if (!brand || !host || closed || dismissed === host) return null;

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
          localStorage.setItem(DISMISSED, host);
          setClosed(true);
        }}
        type="button"
      >
        <X className="size-4" />
      </button>
    </section>
  );
}
