"use client";

import Link from "next/link";

import { useClientBrand } from "@/components/site-config-provider";

/** A client's own address has no hostel directory to offer. */
export function NotFoundLinks() {
  const client = useClientBrand();

  return (
    <div className="mt-6 flex flex-wrap justify-center gap-3">
      <Link
        className="inline-flex h-11 items-center justify-center rounded-lg bg-brand-teal px-5 text-sm font-bold text-white transition hover:brightness-105"
        href="/"
      >
        Go home
      </Link>
      {client ? null : (
        <Link
          className="inline-flex h-11 items-center justify-center rounded-lg border border-border px-5 text-sm font-bold text-foreground transition hover:bg-muted"
          href="/hostels"
        >
          Find hostels
        </Link>
      )}
    </div>
  );
}
