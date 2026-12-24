"use client";

import { FONEPAY_SAME_PHONE } from "@hostel/shared/utils/fonepay-setup";

import { openDocument } from "@/components/document-viewer";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { currency } from "@/app/_components/shared-ui";
import { AlertTriangle, CheckCircle2, Clock, Download, Receipt, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WalletMark } from "@/components/wallet-mark";
import { browserApi } from "@/lib/browser-api";
import { useInvalidateResources } from "@/lib/portal-query";
import { residentEndpoints } from "@/lib/resident-endpoints";

/**
 * One online payment, from QR to receipt, wherever it is shown: inside the pay
 * modal, or on `/resident/payments/checkout/[reference]` for a resident who comes
 * back by link.
 *
 * **It has no authority over money.** Every state comes from our server, which
 * asks the provider directly; nothing in a URL or a redirect decides anything.
 *
 * It asks every few seconds while the QR shows, and at once when the resident
 * returns from their bank app. Closing it loses nothing: the server watches every
 * open attempt by itself and tells the resident when the money lands.
 */

type BankApp = { deeplink: string; icon: string | null; intent: string | null; name: string };

export type CheckoutStatus = {
  amount: number;
  expiresAt: string;
  invoiceId: string;
  provider: string;
  qr: { banks: BankApp[]; payload: string } | null;
  receiptId: string | null;
  reference: string;
  sandbox: boolean;
  settled: boolean;
  status: string;
};

/** Slow enough to be kind to the provider, fast enough not to feel broken. */
const POLL_MS = 2500;
/** Without a QR on screen, about two minutes; the server keeps looking after that. */
const MAX_POLLS = 48;

const NOTES = {
  checking: "Checking with Fonepay…",
  noApp: "That bank app did not open. Pick another, or scan the QR.",
  pending: "No payment yet. This updates by itself once you pay.",
  unreachable: "Could not check just now. It will try again by itself.",
  waiting: "Waiting for your payment…",
} as const;

const never = () => () => {};
const useDevice = (pattern: RegExp) =>
  useSyncExternalStore(never, () => pattern.test(navigator.userAgent), () => false);

export function ResidentCheckoutLive({
  onClose,
  onRetry,
  reference,
}: {
  onClose: () => void;
  /** Back to choosing an amount and a method. */
  onRetry: () => void;
  reference: string;
}) {
  const [status, setStatus] = useState<CheckoutStatus | null>(null);
  const [note, setNote] = useState<keyof typeof NOTES>("waiting");
  const [givenUp, setGivenUp] = useState(false);
  const [qrImage, setQrImage] = useState("");
  const [query, setQuery] = useState("");
  const busy = useRef(false);
  const invalidate = useInvalidateResources();
  // Android browsers lowercase a custom scheme, which bank apps then ignore; the
  // server-built `intent:` URL names the package instead.
  const android = useDevice(/Android/i);
  const mobile = useDevice(/Android|iPhone|iPad/i);

  const settled = status?.settled === true;
  const closed = !settled && (status?.status === "FAILED" || status?.status === "EXPIRED");
  const over = settled || closed;
  const qr = over ? null : (status?.qr ?? null);
  const qrPayload = qr?.payload ?? "";

  const check = useCallback(
    async (quiet: boolean) => {
      if (busy.current) return;
      busy.current = true;
      if (!quiet) setNote("checking");

      try {
        const next = await browserApi<CheckoutStatus>(residentEndpoints.checkoutStatus(reference));
        setStatus(next);
        if (!quiet) setNote("pending");
        // The bill, the totals and the receipts behind this all just changed.
        if (next.settled) invalidate("/api/v1/resident/*");
      } catch {
        // A failed check says nothing about the payment; keep what is on screen.
        if (!quiet) setNote("unreachable");
      } finally {
        busy.current = false;
      }
    },
    [invalidate, reference],
  );

  useEffect(() => {
    if (over) return;

    let polls = 0;
    const first = setTimeout(() => void check(true), 0);
    const timer = setInterval(() => {
      polls += 1;
      if (!qrPayload && polls > MAX_POLLS) {
        setGivenUp(true);
        clearInterval(timer);
        return;
      }
      void check(true);
    }, POLL_MS);
    // Back from the bank app: ask now rather than at the next tick.
    const onReturn = () => {
      if (document.visibilityState === "visible") void check(true);
    };
    document.addEventListener("visibilitychange", onReturn);

    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [check, over, qrPayload]);

  useEffect(() => {
    if (!qrPayload) return;

    let live = true;
    void import("qrcode").then(({ toDataURL }) =>
      toDataURL(qrPayload, { color: { dark: "#000000", light: "#ffffff" }, margin: 4, width: 480 }).then((url) => {
        if (live) setQrImage(url);
      }),
    );

    return () => {
      live = false;
    };
  }, [qrPayload]);

  if (status && over) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-8 text-center" role="status">
        <span
          className={`flex size-16 items-center justify-center rounded-full ${settled ? "bg-role-team-soft text-role-team" : "bg-muted text-muted-foreground"}`}
        >
          {settled ? <CheckCircle2 aria-hidden className="size-9" /> : <Clock aria-hidden className="size-8" />}
        </span>
        <div className="space-y-1.5">
          <h3 className="font-heading text-xl font-bold text-foreground">
            {settled ? `${currency(status.amount)} paid` : "This QR is closed"}
          </h3>
          <p className="text-[13.5px] leading-5 text-muted-foreground">
            {settled
              ? "Your bill is updated and your hostel has been told. Nothing else to do."
              : "It ran out of time, or the bill was paid another way. If you did pay this QR, we still find it and tell you."}
          </p>
        </div>
        <div className="flex w-full flex-col gap-2">
          {status.receiptId ? (
            <button
              className="flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-teal px-4 text-[14px] font-semibold text-white transition hover:bg-brand-teal/90"
              onClick={() =>
                openDocument({ fileName: "receipt.pdf", title: "Receipt", url: residentEndpoints.receiptPdf(status.receiptId!) })
              }
              type="button"
            >
              <Receipt aria-hidden className="size-4" />
              View receipt
            </button>
          ) : null}
          {closed ? (
            <Button className="h-11 rounded-lg" onClick={onRetry} type="button">Make a new QR</Button>
          ) : null}
          <Button className="h-11 rounded-lg" onClick={onClose} type="button" variant="outline">Done</Button>
        </div>
      </div>
    );
  }

  const banks = (qr?.banks ?? []).filter((bank) => bank.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-2">
      <div className="flex flex-col items-center gap-1.5 text-center">
        <WalletMark name={status?.provider ?? "FONEPAY"} size={40} />
        <p className="text-[12.5px] font-medium text-muted-foreground">{qr?.banks.length === 0 ? "Fonepay" : "Checkout by Fonepay"}</p>
        {status ? (
          <p className="font-heading text-[30px] font-bold leading-none tracking-tight text-foreground tabular-nums">
            {currency(status.amount)}
          </p>
        ) : null}
      </div>

      {/* On a phone the QR is on the same screen that would scan it, so the bank
          apps come first. */}
      {mobile && qr && qr.banks.length > 0 ? (
        <section className="w-full space-y-2">
          <h3 className="text-[13px] font-semibold text-foreground">Open your bank app</h3>
          <label className="relative block">
            <span className="sr-only">Search your bank or wallet</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Search your bank" type="search" value={query} />
          </label>
          <ul className="max-h-60 divide-y divide-border/70 overflow-y-auto rounded-xl border border-border/70">
            {banks.map((bank) => (
              <li key={bank.name}>
                <a
                  className="flex min-h-12 items-center gap-3 px-3.5 py-2.5 text-[14px] font-medium text-foreground transition hover:bg-muted"
                  href={android && bank.intent ? bank.intent : bank.deeplink}
                  onClick={() => {
                    setNote("waiting");
                    // Still on this page moments later means no app took the link.
                    setTimeout(() => {
                      if (document.visibilityState === "visible") setNote("noApp");
                    }, 2500);
                  }}
                  rel="noopener noreferrer"
                >
                  {bank.icon ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the bank list's own icon host, not ours to configure
                    <img alt="" className="size-8 object-contain" height={32} src={bank.icon} width={32} />
                  ) : null}
                  {bank.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {qrImage && qr ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing to optimise
        <img alt={`Fonepay QR for ${reference}`} className="size-60 rounded-xl border border-border bg-white" height={240} src={qrImage} width={240} />
      ) : status && !qr ? null : (
        <div className="size-60 animate-pulse rounded-xl bg-muted" />
      )}

      <p aria-live="polite" className="flex items-center gap-2 text-center text-[13.5px] font-medium text-foreground">
        <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-brand-teal" />
        {givenUp ? "Still checking. You can close this, we will tell you." : NOTES[note]}
      </p>
      {qr ? (
        <p className="-mt-2 text-center text-[12.5px] text-muted-foreground">
          Scan with any bank app or wallet. The amount is already in it.
          {mobile && qr.banks.length === 0 ? ` ${FONEPAY_SAME_PHONE}` : null}
        </p>
      ) : null}

      {status?.sandbox ? (
        <p className="flex items-start gap-1.5 rounded-xl bg-amber-50 p-2.5 text-[12px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          Test mode. No real money moves.
        </p>
      ) : null}

      <div className="flex w-full gap-2">
        {qrImage && qr ? (
          <a
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-border px-3 text-[13.5px] font-semibold transition hover:bg-muted"
            download={`fonepay-qr-${reference}.png`}
            href={qrImage}
          >
            <Download aria-hidden className="size-4" />
            Save QR
          </a>
        ) : null}
        <Button className="h-11 flex-1 rounded-lg" disabled={note === "checking"} onClick={() => void check(false)} type="button" variant="outline">
          Check status
        </Button>
      </div>
      <button
        className="min-h-11 text-[13px] font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        onClick={onRetry}
        type="button"
      >
        Change amount or method
      </button>
    </div>
  );
}
