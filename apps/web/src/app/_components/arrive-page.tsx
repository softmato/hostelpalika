"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { AuthHeading, authPrimaryButtonClass } from "@/app/(auth)/auth-fields";
import { AuthShell } from "@/app/(auth)/auth-shell";
import { BrandSpinner } from "@/components/brand-mark";
import { useClientBrand } from "@/components/site-config-provider";
import { apiFetch } from "@/lib/api-url";
import { destinationForRole } from "@/lib/route-access";
import type { Role } from "@/lib/roles";
import { clientOrigin } from "@hostel/shared/brand/our-hosts";
import { addressOf, APP_SESSION_KEY, localPath, startMove, takeMove } from "@hostel/shared/brand/move";

type SignedIn = { accessToken: string; refreshToken?: string; user: { role: Role } };

/**
 * Where somebody comes from the other address and stays signed in: our site to their hostel's
 * own, or back when its branding is off (`packages/shared/src/brand/move.ts`). Asked without a
 * code it sends them to fetch one, and back here.
 */
export function ArrivePage({ ours }: { ours: string }) {
  const query = useSearchParams();
  const webApp = useClientBrand()?.webApp !== false;
  const started = useRef(false);
  const [failure, setFailure] = useState("");

  useEffect(() => {
    // Once: a code and its secret are both good for one try.
    if (started.current) return;
    started.current = true;

    const code = new URLSearchParams(location.hash.slice(1)).get("move");
    const app = query.get("app") === "1";
    const theirs = Boolean(clientOrigin());

    /** Signed in as they came, except where the package has no phone web app: there it is the website. */
    async function spend() {
      const app = query.get("app") === "1" && webApp;
      // Off the address before anything else can read or copy it.
      history.replaceState(null, "", location.pathname + location.search);
      const trip = takeMove();
      const next = trip?.next ?? null;
      const signedOut = app ? "/app" : theirs ? `/login${next ? `?next=${encodeURIComponent(next)}` : ""}` : (next ?? "/login");

      // They were not signed in over there either.
      if (!code || !trip) return location.replace(signedOut);

      const response = await apiFetch("/api/v1/auth/arrive", {
        body: JSON.stringify({ code, secret: trip.secret }),
        headers: { "Content-Type": "application/json", ...(app ? { "x-hostelhub-client": "mobile" } : {}) },
        method: "POST",
      });
      const answer = (await response.json().catch(() => null)) as { data?: SignedIn; message?: string } | null;
      if (!response.ok || !answer?.data) throw new Error(answer?.message ?? "This sign-in link has expired. Please sign in.");

      const { accessToken, refreshToken, user } = answer.data;
      if (app) localStorage.setItem(APP_SESSION_KEY, JSON.stringify({ accessToken, refreshToken }));
      location.replace(app ? (next?.startsWith("/app/") ? next : "/app") : destinationForRole(user.role, next));
    }

    async function fetchCode() {
      const next = localPath(query.get("next"));
      let there = ours;

      // Theirs: they pressed Open, so it is the account they pressed it with, whoever was here before.
      if (!theirs) {
        // Ours, and only an old address led here: somebody signed in already stays who they are.
        const here = app ? localStorage.getItem(APP_SESSION_KEY) : (await apiFetch("/api/v1/auth/me").catch(() => null))?.ok;
        if (here) return location.replace(next ?? (app ? "/app" : "/login"));

        // Only to an address of a client of ours.
        const from = query.get("from") ?? "";
        const known = await apiFetch(`/api/v1/public/brand?host=${encodeURIComponent(from)}`);
        if (!from || !known.ok) return location.replace(next ?? (app ? "/app" : "/login"));
        there = addressOf(from);
      }

      const challenge = await startMove(next);
      const ask = new URLSearchParams({ ...(app ? { app: "1" } : {}), challenge, ...(theirs ? { to: location.hostname } : {}) });
      location.replace(`${there}/leave?${ask}`);
    }

    (code === null ? fetchCode() : spend()).catch((caught: unknown) =>
      setFailure(caught instanceof Error && caught.message ? caught.message : "Could not sign you in. Please sign in again."),
    );
  }, [ours, query, webApp]);

  if (!failure) return <Moving />;

  return (
    <AuthShell footer={<></>} mode="login">
      <div className="flex flex-col gap-7">
        <AuthHeading subtitle={failure} title="Please sign in" />
        <Link className={authPrimaryButtonClass} href={query.get("app") === "1" ? "/app" : "/login"} prefetch={false}>
          Sign in
        </Link>
      </div>
    </AuthShell>
  );
}

/** Both pages last a moment. */
export function Moving() {
  return (
    <main aria-busy className="grid min-h-dvh place-items-center bg-background">
      <BrandSpinner />
      <span className="sr-only">One moment</span>
    </main>
  );
}
