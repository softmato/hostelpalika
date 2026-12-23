"use client";

import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";

import { Moon } from "@/components/icons";
import { memo, useCallback, useState } from "react";

import { Glyph, type GlyphName } from "@/components/glyph";
import { browserApi } from "@/lib/browser-api";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { residentEndpoints } from "@/lib/resident-endpoints";
import { cn } from "@/lib/utils";
import { Message, PageHeader } from "./daily-operations-shared";
import { EmptyState } from "@/app/_components/shared-ui";
import { Input } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CardSkeletons, SectionTitle, titleCase } from "./daily-portal-ui";
import { EmptyInline } from "./portal-dashboard-ui";

type NightStatus = {
  checkedAt: string | null;
  status: string;
};

type Night = {
  answeredAt: string | null;
  changes: number;
  night: string;
  note: string | null;
  reasonCode: string | null;
  source: "RESIDENT" | "WARDEN_OVERRIDE" | "SOS" | null;
  status: string;
};

const REASONS = [
  ["HOME", "At home"],
  ["FRIENDS", "At a friend's"],
  ["TRAVELLING", "Travelling"],
  ["WORKING_LATE", "Working late"],
  ["HOSPITAL", "Hospital"],
] as const;

/** Why, who set it, how often it changed: only what is true of that night. */
function nightDetail(night: Night) {
  if (!night.answeredAt) return "No answer";

  return [
    REASONS.find(([code]) => code === night.reasonCode)?.[1],
    night.note,
    night.source === "WARDEN_OVERRIDE" ? "Set by hostel staff" : null,
    night.changes > 1 ? `Changed ${night.changes} times` : null,
    formatHostelDateTime(night.answeredAt),
  ]
    .filter(Boolean)
    .join(" · ");
}

/* Per DESIGN.md: inside is green, not verified is amber, outside is neutral —
   being out at night is normal life, not a warning. */
const CHOICES: { glyph: GlyphName; status: string; tone: string }[] = [
  { glyph: "home", status: "INSIDE_HOSTEL", tone: "bg-role-team-soft text-role-team" },
  { glyph: "walk", status: "OUTSIDE_HOSTEL", tone: "bg-muted text-foreground" },
  { glyph: "shield-checkmark", status: "MARKED_SAFE", tone: "bg-role-team-soft text-role-team" },
  {
    glyph: "help-circle",
    status: "NOT_VERIFIED",
    tone: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  },
];

export const ResidentNightStatusPageContent = memo(
  function ResidentNightStatusPageContent() {
    const [actionMessage, setActionMessage] = useState("");
    /** Open while they say where they are; `reason` is the preset they tapped. */
    const [askingWhere, setAskingWhere] = useState(false);
    const [reason, setReason] = useState("");
    const [note, setNote] = useState("");
    const invalidate = useInvalidateResources();
    const history = usePortalResource<{ nights: Night[] }>(residentEndpoints.nightStatusHistory);
    const statusResource = usePortalResource<{ status: NightStatus }>(
      residentEndpoints.nightStatus,
      { errorMessage: "Could not load status." },
    );

    const status = statusResource.data?.status ?? null;
    const message = actionMessage || statusResource.message;
    const current = status?.status ?? "NOT_VERIFIED";
    const currentChoice = CHOICES.find((choice) => choice.status === current) ?? CHOICES[3];

    const update = useCallback(
      async (statusValue: string, why: { note?: string; reasonCode?: string } = {}) => {
        try {
          await browserApi(residentEndpoints.nightStatus, {
            body: JSON.stringify({ ...why, source: "WEB", status: statusValue }),
            method: "POST",
          });
          setActionMessage("Night status updated.");
          setAskingWhere(false);
          setReason("");
          setNote("");
          invalidate(residentEndpoints.nightStatus, residentEndpoints.nightStatusHistory, residentEndpoints.dashboard);
        } catch (error) {
          setActionMessage(
            error instanceof Error ? error.message : "Could not update status.",
          );
        }
      },
      [invalidate],
    );

    return (
      <div className="mx-auto max-w-[900px] space-y-5">
        <PageHeader
          description="Tell the hostel where you are tonight."
          icon={Moon}
          title="Night Status"
        />
        <Message value={message} />

        {statusResource.state === "loading" ? (
          <CardSkeletons count={1} />
        ) : statusResource.state === "error" ? (
          <EmptyState label="Your night status could not be loaded." />
        ) : (
          <section className="flex items-center gap-4 rounded-2xl border border-border/70 bg-card p-5">
            <span className={cn("flex size-14 shrink-0 items-center justify-center rounded-2xl", currentChoice.tone)}>
              <Glyph className="size-7" name={currentChoice.glyph} variant="solid" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Tonight</p>
              <p className="font-heading text-[26px] font-bold leading-tight tracking-tight text-foreground">
                {titleCase(current)}
              </p>
              <p className="text-[13px] text-muted-foreground">
                {/* No timestamp when nothing has been recorded — an empty
                    status is not the same as "checked and absent". */}
                {status?.checkedAt ? formatHostelDateTime(status.checkedAt) : "No night status yet today."}
              </p>
            </div>
          </section>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {CHOICES.map((choice) => {
            const on = choice.status === current;

            return (
              <button
                aria-pressed={on}
                className={cn(
                  "flex flex-col items-center gap-2.5 rounded-2xl border bg-card px-3 py-5 text-center transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0",
                  on ? "border-transparent ring-2 ring-role-team" : "border-border/70",
                )}
                key={choice.status}
                onClick={() => (choice.status === "OUTSIDE_HOSTEL" ? setAskingWhere(true) : void update(choice.status))}
                type="button"
              >
                <span className={cn("flex size-12 items-center justify-center rounded-2xl", choice.tone)}>
                  <Glyph className="size-6" name={choice.glyph} variant={on ? "solid" : "line"} />
                </span>
                <span className="text-[13.5px] font-semibold text-foreground">{titleCase(choice.status)}</span>
              </button>
            );
          })}
        </div>

        <section className="space-y-3">
          <SectionTitle>Past nights</SectionTitle>
          {history.state === "loading" ? <CardSkeletons count={1} /> : null}
          {history.data && history.data.nights.length === 0 ? <EmptyInline glyph="moon" label="No nights yet." /> : null}
          {history.data && history.data.nights.length > 0 ? (
            <ul className="divide-y divide-border/60 rounded-2xl border border-border/70 bg-card px-4">
              {history.data.nights.map((night) => (
                <li className="flex items-center justify-between gap-3 py-3" key={night.night}>
                  <div className="min-w-0">
                    {/* Noon in Nepal sits inside the night's own calendar day. */}
                    <p className="text-[13.5px] font-semibold">{formatHostelDate(`${night.night}T12:00:00.000+05:45`)}</p>
                    <p className="text-[12.5px] text-muted-foreground">{nightDetail(night)}</p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold",
                      (CHOICES.find((choice) => choice.status === night.status) ?? CHOICES[3]!).tone,
                    )}
                  >
                    {titleCase(night.status)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <Dialog onOpenChange={setAskingWhere} open={askingWhere}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Where are you tonight?</DialogTitle>
              <DialogDescription>Your warden sees this.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap gap-2">
              {REASONS.map(([code, label]) => (
                <button
                  aria-pressed={reason === code}
                  className={cn(
                    "min-h-10 rounded-full border px-4 text-[13.5px] font-semibold transition",
                    reason === code ? "border-transparent bg-foreground text-background" : "border-border hover:bg-muted",
                  )}
                  key={code}
                  onClick={() => setReason(reason === code ? "" : code)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            <Input label="Anything else (optional)" name="note" onChange={(event) => setNote(event.target.value)} value={note} />
            <DialogFooter>
              <Button
                className="h-10"
                onClick={() =>
                  void update("OUTSIDE_HOSTEL", {
                    note: note.trim() || undefined,
                    reasonCode: reason || (note.trim() ? "OTHER" : undefined),
                  })
                }
                type="button"
              >
                I am outside
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    );
  },
);
