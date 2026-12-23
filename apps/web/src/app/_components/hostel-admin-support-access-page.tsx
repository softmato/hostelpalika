"use client";

import { RowMark } from "@/app/_components/hostel-admin-page-ui";
import { PortalPageHeader, SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { EmptyState, LoadingRows, Panel } from "@/app/_components/shared-ui";
import { ChevronDown } from "@/components/icons";
import { usePortalResource } from "@/lib/portal-query";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { formatHostelDateTime, formatHostelTime } from "@hostel/shared/calendar/bs";
import { Message } from "./core-portal-shared";

type SupportSession = {
  adminName: string;
  /** Every change made; `log` carries only the latest of them. */
  changes: number;
  createdAt: string;
  /** Null while open, and when the time ran out without anyone closing it. */
  endedAt: string | null;
  expiresAt: string;
  id: string;
  isActive: boolean;
  log: { action: string; area: string; at: string; id: string }[];
};

/** The times the platform's support opened this hostel's portal, and every change made. Read only. */
export function HostelAdminSupportAccessPage() {
  const { data, message, state } = usePortalResource<{ sessions: SupportSession[] }>(
    "/api/v1/hostel-admin/support-sessions",
    { errorMessage: "Could not load support access." },
  );

  return (
    <div className="mx-auto max-w-[1448px] space-y-5">
      <PortalPageHeader
        description={`Every time ${PLATFORM_NAME} support opened your portal, and what they changed.`}
        title="Support access"
      />
      <Message value={message} />
      {state === "loading" ? <LoadingRows /> : null}
      {data ? (
        <Panel>
          {data.sessions.length === 0 ? (
            <EmptyState glyph="shield-checkmark" label="Support has not opened your portal." />
          ) : (
            <div className="divide-y divide-border/60">
              {data.sessions.map((session) => (
                <SessionRow key={session.id} session={session} />
              ))}
            </div>
          )}
        </Panel>
      ) : null}
    </div>
  );
}

function SessionRow({ session }: { session: SupportSession }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <RowMark glyph="shield-checkmark" tone={session.isActive ? "brand" : "neutral"} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold text-foreground">{session.adminName}</p>
          <p className="text-[12px] text-muted-foreground">
            Opened {formatHostelDateTime(session.createdAt)}
            {session.isActive ? "" : ` · Closed ${formatHostelTime(session.endedAt ?? session.expiresAt)}`}
          </p>
        </div>
        {session.isActive ? <SoftBadge tone="green">Open now</SoftBadge> : null}
        <span className="text-[12.5px] tabular-nums text-muted-foreground">
          {session.changes} {session.changes === 1 ? "change" : "changes"}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition group-open:rotate-180" />
      </summary>
      <div className="pb-3 sm:pl-12">
        {session.log.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Nothing was changed.</p>
        ) : (
          <ul className="space-y-1.5 text-[13px]">
            {session.log.map((entry) => (
              <li className="flex gap-3" key={entry.id}>
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{formatHostelTime(entry.at)}</span>
                <span className="w-20 shrink-0 font-semibold text-foreground">{entry.action}</span>
                <span className="min-w-0 text-foreground">{entry.area}</span>
              </li>
            ))}
          </ul>
        )}
        {session.changes > session.log.length && session.log.length > 0 ? (
          <p className="mt-2 text-[12px] text-muted-foreground">Only the latest {session.log.length} are listed.</p>
        ) : null}
      </div>
    </details>
  );
}
