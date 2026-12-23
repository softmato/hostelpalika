"use client";

import { formatHostelDate, hostelDayParts } from "@hostel/shared/calendar/bs";
import { memo, useMemo, useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import {
  EmptyInline,
  FilterSelect,
  RoleButton,
  SectionCard,
  SoftBadge,
  ToggleSwitch,
} from "@/app/_components/portal-dashboard-ui";
import { EmptyState, Input, Select, TextArea } from "@/app/_components/shared-ui";
import { AlertTriangle, Megaphone, Plus } from "@/components/icons";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { toast } from "@/stores/toast-store";

import type { Notice } from "./hostel-admin-shared";

type Standing = "LIVE" | "SCHEDULED" | "EXPIRED";

type Draft = {
  category: string;
  content: string;
  expiresOn: string;
  isUrgent: boolean;
  publishOn: string;
  targetAudience: string;
  title: string;
};

const CATEGORIES = [
  ["GENERAL", "General"],
  ["EVENT", "Event"],
  ["RULE", "Rule"],
  ["MAINTENANCE", "Maintenance"],
  ["PAYMENT", "Payment"],
  ["FOOD", "Food"],
  ["URGENT", "Urgent"],
] as const;

const AUDIENCES = [
  ["ALL", "Everyone"],
  ["RESIDENTS", "Residents"],
  ["GUARDIANS", "Guardians"],
] as const;

const STANDING = {
  EXPIRED: { label: "Expired", tone: "slate" },
  LIVE: { label: "Live", tone: "green" },
  SCHEDULED: { label: "Scheduled", tone: "amber" },
} as const;

const BLANK: Draft = {
  category: "GENERAL",
  content: "",
  expiresOn: "",
  isUrgent: false,
  publishOn: "",
  targetAudience: "ALL",
  title: "",
};

/** A notice has no status field: its two dates are its status. */
export function noticeStanding(notice: Pick<Notice, "expiresAt" | "publishedAt">, now = Date.now()): Standing {
  if (notice.publishedAt && Date.parse(notice.publishedAt) > now) return "SCHEDULED";
  return notice.expiresAt && Date.parse(notice.expiresAt) <= now ? "EXPIRED" : "LIVE";
}

/** `YYYY-MM-DD` in the hostel's own day, for a date input. */
function toDayInput(value?: string) {
  if (!value) return "";
  const { day, month, year } = hostelDayParts(new Date(value));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A notice goes out at the start of its day and stops at the end of its day, Nepal time. */
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:45`).toISOString();
const dayEnd = (day: string) => new Date(`${day}T23:59:59+05:45`).toISOString();

const labelOf = (options: readonly (readonly [string, string])[], value?: string) =>
  options.find(([key]) => key === value)?.[1] ?? options[0]![1];

export const HostelAdminNoticeBoard = memo(function HostelAdminNoticeBoard() {
  const invalidate = useInvalidateResources();
  const { confirm, confirmDialog } = useConfirm();
  const { data, state } = usePortalResource<{ notices: Notice[] }>(hostelAdminEndpoints.notices, {
    errorMessage: "Could not load notices.",
  });
  const notices = useMemo(() => data?.notices ?? [], [data]);
  const [standing, setStanding] = useState("");
  const [editing, setEditing] = useState<Notice | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [busy, setBusy] = useState(false);
  const existing = editing && editing !== "new" ? editing : null;
  const shown = standing ? notices.filter((notice) => noticeStanding(notice) === standing) : notices;
  const patch = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));

  const open = (notice: Notice | "new") => {
    setEditing(notice);
    setDraft(
      notice === "new"
        ? BLANK
        : {
            category: notice.category,
            content: notice.content,
            expiresOn: toDayInput(notice.expiresAt),
            isUrgent: notice.isUrgent,
            publishOn: toDayInput(notice.publishedAt),
            targetAudience: notice.targetAudience ?? "ALL",
            title: notice.title,
          },
    );
  };

  const send = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      await browserApi(existing ? `${NOTICES}/${existing.id}` : NOTICES, {
        body: JSON.stringify(body),
        method: existing ? "PATCH" : "POST",
      });
      invalidate(hostelAdminEndpoints.notices);
      toast.success(done);
      setEditing(null);
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Notice not saved" });
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const { expiresOn, publishOn, ...rest } = draft;
    // An untouched date is left out: sending it back would move "now" to midnight.
    const moved = publishOn && publishOn !== toDayInput(existing?.publishedAt);

    void send(
      {
        ...rest,
        content: rest.content.trim(),
        expiresAt: expiresOn ? dayEnd(expiresOn) : existing ? null : undefined,
        publishedAt: moved ? dayStart(publishOn) : undefined,
        title: rest.title.trim(),
      },
      existing ? "Notice saved" : moved && Date.parse(dayStart(publishOn)) > Date.now() ? "Notice scheduled" : "Notice published",
    );
  };

  const expire = async () => {
    if (
      await confirm({
        actionLabel: "Expire now",
        description: "It leaves the board. Who read it stays on record.",
        title: "Expire this notice?",
        tone: "destructive",
      })
    ) {
      void send({ expiresAt: new Date(Date.now() - 1000).toISOString() }, "Notice expired");
    }
  };

  const ready = draft.title.trim().length > 1 && draft.content.trim().length > 1;

  return (
    <SectionCard
      actions={
        <div className="flex items-center gap-2">
          <FilterSelect
            defaultLabel="All"
            label="Show"
            onChange={setStanding}
            options={Object.entries(STANDING).map(([value, { label }]) => ({ label, value }))}
            value={standing}
          />
          <RoleButton className="h-9 rounded-xl" onClick={() => open("new")} tone="admin" type="button" variant="outline">
            <Plus className="size-4" />
            Post
          </RoleButton>
        </div>
      }
      title={`On the board · ${shown.length}`}
    >
      {confirmDialog}
      {state === "loading" ? (
        <div className="grid gap-2.5 lg:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div className="h-24 animate-pulse rounded-2xl bg-muted/50" key={index} />
          ))}
        </div>
      ) : null}
      {state === "error" ? <EmptyState label="Notices could not be loaded." /> : null}
      {state === "ready" && shown.length === 0 ? (
        <EmptyInline glyph="megaphone" label={standing ? "Nothing here." : "No notices published yet."} />
      ) : null}
      <div className="grid gap-2.5 lg:grid-cols-2">
        {shown.map((notice) => {
          const status = STANDING[noticeStanding(notice)];

          return (
            <button
              className="flex items-start gap-3 rounded-2xl border border-border/70 p-3.5 text-left transition duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-role-admin motion-reduce:transform-none"
              key={notice.id}
              onClick={() => open(notice)}
              type="button"
            >
              <span
                className={`flex size-9 shrink-0 items-center justify-center rounded-full ${
                  notice.isUrgent
                    ? "bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400"
                    : "bg-role-team-soft text-role-team"
                }`}
              >
                {notice.isUrgent ? <AlertTriangle className="size-[17px]" /> : <Megaphone className="size-[17px]" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="truncate text-[13.5px] font-bold text-foreground">{notice.title}</span>
                  <SoftBadge className="shrink-0" tone={status.tone}>{status.label}</SoftBadge>
                </span>
                <span className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
                  {notice.content}
                </span>
                <span className="mt-1.5 block truncate text-[12px] text-muted-foreground">
                  {[
                    labelOf(CATEGORIES, notice.category),
                    labelOf(AUDIENCES, notice.targetAudience),
                    formatHostelDate(notice.publishedAt),
                    notice.expiresAt ? `until ${formatHostelDate(notice.expiresAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <Dialog onOpenChange={(next) => (next ? null : setEditing(null))} open={editing !== null}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{existing ? "Edit notice" : "Post on the board"}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && !busy) save();
            }}
          >
            <Input label="Title" name="title" onChange={(event) => patch({ title: event.target.value })} required value={draft.title} />
            <TextArea label="Message" name="content" onChange={(event) => patch({ content: event.target.value })} value={draft.content} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Category" name="category" onChange={(event) => patch({ category: event.target.value })} value={draft.category}>
                {CATEGORIES.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
              <Select label="Who sees it" name="audience" onChange={(event) => patch({ targetAudience: event.target.value })} value={draft.targetAudience}>
                {AUDIENCES.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
              <Input hint="Blank = now" label="Goes out on" name="publishOn" onChange={(event) => patch({ publishOn: event.target.value })} type="date" value={draft.publishOn} />
              <Input hint="Blank = never" label="Ends on" min={draft.publishOn || undefined} name="expiresOn" onChange={(event) => patch({ expiresOn: event.target.value })} type="date" value={draft.expiresOn} />
            </div>
            <ToggleSwitch checked={draft.isUrgent} label="Urgent" onChange={(isUrgent) => patch({ isUrgent })} tone="admin" />
            <div className="flex flex-wrap justify-end gap-2">
              {existing && noticeStanding(existing) !== "EXPIRED" ? (
                <RoleButton className="mr-auto" disabled={busy} onClick={() => void expire()} tone="admin" type="button" variant="outline">
                  Expire now
                </RoleButton>
              ) : null}
              <RoleButton disabled={busy || !ready} tone="admin" type="submit">
                {busy ? "Saving…" : existing ? "Save" : "Publish"}
              </RoleButton>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
});

const NOTICES = "/api/v1/hostel-admin/notices";
