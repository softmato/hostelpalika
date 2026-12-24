"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ApiRequestError, browserApi } from "@/lib/browser-api";
import { holdSupportTab } from "@/lib/support-tab";
import { useSessionStore } from "@/stores/session-store";
import { toast } from "@/stores/toast-store";

const SUPPORT_DESK = "/platform/support";

/**
 * On top of a hostel's portal while a superadmin is working in it: whose portal,
 * how long is left, and the way out. The session comes with `/auth/me`
 * (`PortalAccount` stores it); everyone else renders nothing. In the page's
 * flow, so the shell below is shortened by its height rather than covered, and
 * with no layer of its own: a drawer or a dialog opens over it. The gates nobody
 * can dismiss start under it instead (`--support-bar`, globals.css), so the way
 * out stays in reach.
 */
export function SupportSessionBanner() {
  const session = useSessionStore((state) => state.user?.supportSession ?? null);
  const [now, setNow] = useState(() => Date.now());
  const [ending, setEnding] = useState(false);
  const endsAt = session ? Date.parse(session.expiresAt) : Number.NaN;

  useEffect(() => {
    if (!Number.isFinite(endsAt)) return;

    const tick = () => {
      if (Date.now() >= endsAt) window.location.assign(SUPPORT_DESK);
      else setNow(Date.now());
    };
    tick();
    const timer = window.setInterval(tick, 5_000);

    return () => window.clearInterval(timer);
  }, [endsAt]);

  // Tells the Support page this portal is open, until the tab closes.
  const sessionId = session?.id;
  useEffect(() => (sessionId ? holdSupportTab(sessionId) : undefined), [sessionId]);

  if (!session) return null;

  async function end(id: string) {
    setEnding(true);

    try {
      await browserApi(`/api/v1/platform/support-sessions/${id}/end`, { method: "POST" });
    } catch (error) {
      // Refused (already over) still leaves; anything else may have left it open.
      if (!(error instanceof ApiRequestError) || (error.status ?? 500) >= 500) {
        toast.error("Could not end the session. Try again.");
        setEnding(false);
        return;
      }
    }

    // Closes the tab the support desk opened; a tab opened any other way stays, so it goes back there.
    window.close();
    window.location.assign(SUPPORT_DESK);
  }

  const minutes = Math.max(1, Math.ceil((endsAt - now) / 60_000));

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-3 border-b border-warning/40 bg-[color-mix(in_oklch,var(--warning)_14%,var(--background))] px-3.5 text-[13px] text-foreground md:px-6 [&~[data-portal-shell]]:h-[calc(100dvh-2.5rem)]"
      data-support-bar
      role="status"
    >
      <p className="min-w-0 flex-1 truncate">
        <span className="font-semibold">Support · {session.hostelName}</span>
        <span className="hidden text-muted-foreground sm:inline"> · Every change is logged and the hostel is told</span>
      </p>
      <span className="shrink-0 font-semibold tabular-nums text-warning">{minutes} min left</span>
      <Button loading={ending} onClick={() => void end(session.id)} size="sm" variant="outline">
        End session
      </Button>
    </div>
  );
}
