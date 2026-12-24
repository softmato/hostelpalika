"use client";

import { useEffect, useRef, useState } from "react";

import { Moving } from "@/app/_components/arrive-page";
import { AuthHeading, authPrimaryButtonClass } from "@/app/(auth)/auth-fields";
import { AuthShell } from "@/app/(auth)/auth-shell";
import { apiFetch } from "@/lib/api-url";
import type { ClientBrand } from "@/lib/client-brand";
import { clientOrigin } from "@hostel/shared/brand/our-hosts";
import { addressOf, APP_SESSION_KEY, googleTrip, pressedOpen } from "@hostel/shared/brand/move";

type Answer<T> = { data?: T; errorCode?: string; message?: string } | null;

async function post<T>(path: string, body: object, headers: Record<string, string> = {}) {
  const response = await apiFetch(path, { body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers }, method: "POST" });

  return { answer: (await response.json().catch(() => null)) as Answer<T>, status: response.status };
}

/** The phone web app's session, renewed if its short half ran out; null when nobody is signed in. */
async function askAsApp<T>(path: string, body: object) {
  const mobile = { "x-hostelhub-client": "mobile" };
  const kept = JSON.parse(localStorage.getItem(APP_SESSION_KEY) ?? "null") as { accessToken: string; refreshToken: string } | null;
  if (!kept) return { answer: null, status: 401 };

  const first = await post<T>(path, body, { ...mobile, authorization: `Bearer ${kept.accessToken}` });
  if (first.status !== 401) return first;

  const renewed = await post<{ accessToken: string; refreshToken: string }>("/api/v1/auth/refresh", { refreshToken: kept.refreshToken }, mobile);
  if (!renewed.answer?.data?.refreshToken) return first;
  // The old one is spent: this app stays signed in with the new one.
  const { accessToken, refreshToken } = renewed.answer.data;
  localStorage.setItem(APP_SESSION_KEY, JSON.stringify({ accessToken, refreshToken }));

  return post<T>(path, body, { ...mobile, authorization: `Bearer ${accessToken}` });
}

/** The brand at an address, or null: not an address of ours to send anybody to. */
async function brandOf(host: string) {
  const response = await apiFetch(`/api/v1/public/brand?host=${encodeURIComponent(host)}`);
  if (!response.ok) return null;

  return ((await response.json()) as { data: { brand: ClientBrand | null } }).data;
}

/**
 * Where somebody is sent on to the other address, still signed in: the other half of
 * `arrive-page.tsx`. Google's answer to a sign-in at a client's address comes through here too.
 * The code goes in the part of the address that is never sent to a server.
 */
export function LeavePage({ ours }: { ours: string }) {
  const started = useRef(false);
  const [failure, setFailure] = useState("");
  const [ask, setAsk] = useState<{ go: () => void; name: string } | null>(null);
  const [back, setBack] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const hash = new URLSearchParams(location.hash.slice(1));
    const query = new URLSearchParams(location.search);
    history.replaceState(null, "", location.pathname);

    const fail = (caught: unknown) =>
      setFailure(caught instanceof Error && caught.message ? caught.message : "Check your connection and try again.");
    const arrive = (there: string, app: boolean, code: string) => location.replace(`${there}/arrive${app ? "?app=1" : ""}#move=${code}`);

    async function fromGoogle({ app, host }: { app: boolean; host: string }) {
      if (!(await brandOf(host))) throw new Error("This link does not work.");
      const there = addressOf(host);
      const home = `${there}${app ? "/app" : "/login"}`;
      const idToken = hash.get("id_token");
      // They backed out on Google's page.
      if (!idToken) return location.replace(home);

      setBack(home);
      const { answer } = await post<{ code: string; to: string }>("/api/v1/auth/move/google", { idToken, to: host });
      if (!answer?.data) throw new Error(answer?.message);
      arrive(addressOf(answer.data.to), app, answer.data.code);
    }

    async function sendOn() {
      const app = query.get("app") === "1";
      const challenge = query.get("challenge") ?? "";
      const to = query.get("to") ?? "";
      const theirs = Boolean(clientOrigin());
      const brand = theirs ? null : await brandOf(to);
      if (!challenge || (!theirs && !brand)) throw new Error("This link does not work.");
      const there = theirs ? ours : addressOf(to);

      const go = async () => {
        const body = { challenge, ...(theirs ? {} : { to }) };
        const { answer, status } = await (app ? askAsApp<{ code: string }>("/api/v1/auth/move", body) : post<{ code: string }>("/api/v1/auth/move", body));
        // Not signed in here, or with other hostels too (G1): they sign in there.
        if (answer?.data || status === 401 || (theirs && status === 403)) return arrive(there, app, answer?.data?.code ?? "");
        throw new Error(answer?.message);
      };

      // Nobody is signed in at an address they do not control because of a link they opened.
      if (theirs || pressedOpen(to)) return go();
      setAsk({ go: () => { setAsk(null); go().catch(fail); }, name: brand?.brand?.name ?? to });
    }

    const trip = googleTrip(hash.get("state"));
    (trip && !clientOrigin() ? fromGoogle(trip) : sendOn()).catch(fail);
  }, [ours]);

  if (!failure && !ask) return <Moving />;

  return (
    <AuthShell footer={<></>} mode="login">
      <div className="flex flex-col gap-7">
        {ask ? (
          <>
            <AuthHeading subtitle="Your hostel has its own portal. You stay signed in." title={ask.name} />
            <button className={authPrimaryButtonClass} onClick={ask.go} type="button">
              Continue
            </button>
          </>
        ) : (
          <>
            <AuthHeading subtitle={failure} title="Could not open it" />
            <a className={authPrimaryButtonClass} href={back ?? "/"}>
              Go back
            </a>
          </>
        )}
      </div>
    </AuthShell>
  );
}
