"use client";

import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";
import {
  HISTORY_FILE_FIELDS,
  historyFieldLabel,
  historyValue,
  historyWho,
  type ResidentHistoryEntry,
} from "@hostel/shared/constants/resident-history";

import { MediaButton } from "@/components/media-lightbox";
import { LoadingRows } from "@/app/_components/shared-ui";
import { apiUrl } from "@/lib/api-url";
import { usePortalResource } from "@/lib/portal-query";

import { EmptyInline } from "./portal-dashboard-ui";

/** A file value: the old or new picture, opened in the viewer. */
function HistoryFile({ id, label }: { id: unknown; label: string }) {
  if (typeof id !== "string" || !id) return <span className="text-muted-foreground">—</span>;
  const src = apiUrl(`/api/v1/files/${id}/url`);
  return (
    <MediaButton className="block size-14 overflow-hidden rounded-lg border border-border bg-muted" item={{ kind: "image", src, title: label }} label={`Open ${label}`}>
      {/* Private, served by the authenticated file route; the optimizer has no cookies. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt={label} className="size-full object-cover" src={apiUrl(`/api/v1/files/${id}/url?variant=THUMBNAIL`)} />
    </MediaButton>
  );
}

/**
 * Every change to what the hostel holds on this person — staff edits and the
 * resident's own ID-card changes — with the old value kept. Grouped by day, the
 * day heading outside the card.
 */
export function ResidentHistorySection({ residentId }: { residentId: string }) {
  const query = usePortalResource<{ history: ResidentHistoryEntry[] }>(`/api/v1/hostel-admin/residents/${residentId}/history`);

  if (query.state === "loading") return <LoadingRows />;
  if (query.state === "error") return <EmptyInline label="Changes could not be loaded." />;
  const entries = query.data?.history ?? [];
  if (!entries.length) return <EmptyInline label="No changes since they joined." />;

  const days: { day: string; items: ResidentHistoryEntry[] }[] = [];
  for (const entry of entries) {
    const day = formatHostelDate(entry.at);
    const last = days[days.length - 1];
    if (last?.day === day) last.items.push(entry);
    else days.push({ day, items: [entry] });
  }

  return (
    <div className="space-y-3">
      {days.map(({ day, items }) => (
        <div className="space-y-1.5" key={day}>
          <p className="text-xs font-semibold text-muted-foreground">{day}</p>
          {items.map((entry) => (
            <div className="rounded-xl border border-border bg-muted/15 p-3" key={entry.id}>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <p className="text-sm font-bold text-foreground">{historyWho(entry)}</p>
                <p className="shrink-0 text-xs text-muted-foreground">{formatHostelDateTime(entry.at)}</p>
              </div>
              <dl className="space-y-1.5">
                {entry.changes.map((change) => (
                  <div className="grid grid-cols-[7.5rem_1fr] gap-2 text-xs" key={change.field}>
                    <dt className="font-semibold text-muted-foreground">{historyFieldLabel(change.field)}</dt>
                    <dd className="min-w-0">
                      {HISTORY_FILE_FIELDS.has(change.field) ? (
                        <span className="flex items-center gap-2">
                          <HistoryFile id={change.from} label={`Old ${historyFieldLabel(change.field)}`} />
                          <span aria-hidden className="text-muted-foreground">→</span>
                          <HistoryFile id={change.to} label={`New ${historyFieldLabel(change.field)}`} />
                        </span>
                      ) : (
                        <span className="break-words">
                          <span className="text-muted-foreground line-through">{historyValue(change.from)}</span>
                          <span aria-hidden className="mx-1.5 text-muted-foreground">→</span>
                          <span className="font-semibold text-foreground">{historyValue(change.to)}</span>
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
