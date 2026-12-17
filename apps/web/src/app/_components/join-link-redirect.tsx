"use client";

import { AlertTriangle } from "@/components/icons";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { PublicShell } from "@/app/_components/shared";
import { browserApi } from "@/lib/browser-api";

/**
 * `/join/{token}` — an old join-link QR. There is one form now (owner,
 * 2026-12-16): this opens the hostel's Form QR with "I already live in this
 * hostel" switched on, since the join link was made for people living there.
 */
export function JoinLinkRedirect({ token }: { token: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");

  useEffect(() => {
    let live = true;

    browserApi<{ formToken: string }>(`/api/v1/public/join/${encodeURIComponent(token)}`)
      .then(({ formToken }) => {
        if (live) router.replace(`/join/apply/${encodeURIComponent(formToken)}?existing=1`);
      })
      .catch((caught: unknown) => {
        if (live) setMessage(caught instanceof Error ? caught.message : "This link does not work any more.");
      });

    return () => {
      live = false;
    };
  }, [router, token]);

  return (
    <PublicShell footer={false}>
      <main className="mx-auto w-full max-w-xl px-4 py-10">
        {message ? (
          <section className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <AlertTriangle className="size-8 text-warning" />
            <h1 className="text-lg font-bold">This link does not open</h1>
            <p className="text-sm text-muted-foreground">{message} Ask the hostel for their QR.</p>
          </section>
        ) : (
          <Skeleton className="h-96 w-full rounded-2xl" />
        )}
      </main>
    </PublicShell>
  );
}
