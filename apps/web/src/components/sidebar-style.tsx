"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { Glyph, type GlyphName } from "@/components/glyph";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import type { UiPreference } from "@/lib/usage/usage.types";
import { cn } from "@/lib/utils";

export type SidebarStyle = UiPreference["sidebarStyle"];

const URL = "/api/v1/account/ui-preferences";
/** The announcement film in the public bucket. A new cut takes a new `v` folder: it is cached for a year. */
const FILM = "https://media.softmato.com/hostelproject/announcements/v1/sidebar-styles";

/** Not per branch: the choice belongs to the account, so every workspace shares one entry. */
const QUERY_KEY = ["ui-preferences"];
/** The last answer, so the next load paints the right sidebar before the server replies. */
const PAINT_KEY = "hostelpalika:sidebar-style";

const STYLES: { glyph: GlyphName; hint: string; label: string; value: SidebarStyle }[] = [
  { glyph: "grid", hint: "Sections on a rail, pages beside it", label: "Compact", value: "compact" },
  { glyph: "list", hint: "Every page in one open list", label: "Open", value: "open" },
];

function readPaint(): SidebarStyle {
  try {
    return window.localStorage.getItem(PAINT_KEY) === "open" ? "open" : "compact";
  } catch {
    return "compact";
  }
}

function writePaint(style: SidebarStyle) {
  try {
    window.localStorage.setItem(PAINT_KEY, style);
  } catch {
    // The server still has it.
  }
}

const noSubscription = () => () => {};

/** The account's sidebar choice: saved on the server, painted from the browser's copy. */
export function useSidebarStyle(enabled: boolean) {
  const client = useQueryClient();
  const painted = useSyncExternalStore(noSubscription, readPaint, (): SidebarStyle => "compact");
  const { data } = useQuery({
    enabled,
    queryFn: () => browserApi<{ preference: UiPreference }>(URL),
    queryKey: QUERY_KEY,
    staleTime: 5 * 60_000,
  });
  const preference = data?.preference;
  const style: SidebarStyle = enabled ? (preference?.sidebarStyle ?? painted) : "compact";

  useEffect(() => {
    if (preference) writePaint(preference.sidebarStyle);
  }, [preference]);

  const save = useCallback(
    (patch: { sidebarIntroSeen?: true; sidebarStyle?: SidebarStyle }) => {
      if (patch.sidebarStyle) writePaint(patch.sidebarStyle);
      void client.cancelQueries({ queryKey: QUERY_KEY });
      client.setQueryData<{ preference: UiPreference }>(QUERY_KEY, (current) => ({
        preference: { sidebarIntroSeen: false, sidebarStyle: readPaint(), ...current?.preference, ...patch },
      }));
      // A failed save keeps the choice on this browser; the next load asks the server again.
      void browserApi(URL, {
        body: JSON.stringify(patch),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      }).catch(() => undefined);
    },
    [client],
  );

  return { preference, save, style };
}

/** What the settings screen needs from the portal shell around it. */
export const PortalSettingsContext = createContext<{
  canPickSidebar: boolean;
  pickStyle: (style: SidebarStyle) => void;
  style: SidebarStyle;
  tone: string;
} | null>(null);

/** A thumbnail of each sidebar, drawn in blocks. */
function Preview({ value }: { value: SidebarStyle }) {
  const lines = (count: number) =>
    Array.from({ length: count }, (_, index) => (
      <span className={cn("block h-1 rounded-full", index === 0 ? "bg-primary" : "bg-foreground/15")} key={index} />
    ));

  return (
    <span aria-hidden className="flex h-24 overflow-hidden rounded-lg border border-border bg-muted/60">
      {value === "compact" ? (
        <>
          <span className="flex w-6 flex-col items-center gap-1.5 border-r border-border bg-background py-2 dark:bg-card">
            {[0, 1, 2, 3].map((index) => (
              <span className={cn("size-2.5 rounded-[3px]", index === 0 ? "bg-primary" : "bg-foreground/15")} key={index} />
            ))}
          </span>
          <span className="flex w-14 flex-col gap-2 border-r border-border bg-background p-2 dark:bg-card">{lines(4)}</span>
        </>
      ) : (
        <span className="flex w-20 flex-col gap-[5px] bg-background p-2 dark:bg-card">{lines(9)}</span>
      )}
      <span className="flex flex-1 flex-col gap-2 p-2">
        <span className="block h-5 rounded bg-primary/70" />
        <span className="block flex-1 rounded bg-background dark:bg-card" />
      </span>
    </span>
  );
}

/** The two sidebars as cards; the chosen one carries the green. */
export function SidebarStyleCards({ onPick, style }: { onPick: (style: SidebarStyle) => void; style: SidebarStyle }) {
  return (
    <div aria-label="Sidebar style" className="grid gap-3 sm:grid-cols-2" role="radiogroup">
      {STYLES.map((option) => (
        <button
          aria-checked={style === option.value}
          aria-label={`${option.label} sidebar`}
          className={cn(
            "grid gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
            style === option.value ? "border-primary ring-1 ring-primary" : "border-border hover:bg-muted/60",
          )}
          key={option.value}
          onClick={() => onPick(option.value)}
          role="radio"
          type="button"
        >
          <Preview value={option.value} />
          <span className="flex items-center gap-2 px-0.5">
            <Glyph className={cn("size-4 shrink-0", style === option.value && "text-role-team")} name={option.glyph} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold">{option.label}</span>
              <span className="block text-[12px] text-muted-foreground">{option.hint}</span>
            </span>
            {style === option.value ? (
              <Glyph className="size-4 shrink-0 text-primary" name="checkmark-circle" variant="solid" />
            ) : null}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * Shown once per account, just after the dashboard has painted: the film of the
 * two sidebars, and the choice. Picking closes the card so the real sidebar can
 * be watched building.
 */
export function SidebarIntro({
  onClose,
  onPick,
  style,
}: {
  onClose: () => void;
  onPick: (style: SidebarStyle) => void;
  style: SidebarStyle;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  function close() {
    setOpen(false);
    onClose();
  }

  return (
    <Dialog onOpenChange={(next) => !next && close()} open={open}>
      <DialogContent className="gap-4 sm:max-w-2xl">
        <div className="pr-8">
          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-primary">
            New
          </span>
          <DialogTitle className="mt-2 text-lg font-bold">Two sidebars. Pick yours.</DialogTitle>
          <DialogDescription className="sr-only">
            A short film switching between the Compact and Open sidebars. You can change it any time in Settings, under Appearance.
          </DialogDescription>
        </div>

        <video
          autoPlay
          className="aspect-video w-full rounded-xl border border-border bg-muted"
          controls
          loop
          muted
          playsInline
          poster={`${FILM}.jpg`}
          preload="metadata"
          src={`${FILM}.mp4`}
        />

        <SidebarStyleCards
          onPick={(next) => {
            close();
            onPick(next);
          }}
          style={style}
        />

        <button
          className="h-11 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground transition hover:brightness-110"
          onClick={close}
          type="button"
        >
          Keep as it is
        </button>
      </DialogContent>
    </Dialog>
  );
}
