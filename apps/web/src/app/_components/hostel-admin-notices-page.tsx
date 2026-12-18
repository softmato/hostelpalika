"use client";

import { AlertTriangle, Megaphone, Send } from "@/components/icons";
import { memo, useMemo, useState } from "react";

import { EmptyState } from "@/app/_components/shared-ui";
import {
  EmptyInline,
  PortalPageHeader,
  RoleButton,
  SectionCard,
  SoftBadge,
} from "@/app/_components/portal-dashboard-ui";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";

import { type Notice } from "./hostel-admin-shared";
import { HostelAdminNoticePushes } from "./hostel-admin-notice-pushes";
import { HostelAdminNotificationsPageContent } from "./hostel-admin-notifications-page";

export const HostelAdminNoticesPage = memo(function HostelAdminNoticesPage() {
  // Bumped by the header buttons; each section opens its own composer.
  const [newNotice, setNewNotice] = useState(0);
  const [newMessage, setNewMessage] = useState(0);
  const workspaceHref = useWorkspaceHref();
  const noticesResource = usePortalResource<{ notices: Notice[] }>(
    hostelAdminEndpoints.notices,
    { errorMessage: "Could not load notices." },
  );

  const notices = useMemo(
    () => noticesResource.data?.notices ?? [],
    [noticesResource.data],
  );
  const state = noticesResource.state;
  const message = noticesResource.message;

  return (
    <div className="mx-auto max-w-[1448px] space-y-5">
      <PortalPageHeader
        actions={
          <>
            <RoleButton className="h-9 rounded-xl" onClick={() => setNewMessage((n) => n + 1)} tone="admin" type="button" variant="outline">
              <Send className="size-4" />
              Message
            </RoleButton>
            <RoleButton className="h-9 rounded-xl" onClick={() => setNewNotice((n) => n + 1)} tone="admin" type="button">
              <Megaphone className="size-4" />
              New notice
            </RoleButton>
          </>
        }
        breadcrumb={[{ href: workspaceHref("/hostel-admin"), label: "Home" }, "Notices"]}
        description="On the board and residents' phones — now, later, or by day and floor."
        title="Notices"
      />
      {message ? (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-[12.5px] text-foreground">
          {message}
        </div>
      ) : null}

      <HostelAdminNoticePushes composeKey={newNotice} />
      <HostelAdminNotificationsPageContent composeKey={newMessage} />

      <div>
        <SectionCard title={`On the board · ${notices.length}`}>
          {state === "loading" ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, index) => (
                <div
                  className="h-20 animate-pulse rounded-xl border border-border/60 bg-muted/30"
                  key={index}
                />
              ))}
            </div>
          ) : null}
          {state === "error" ? <EmptyState label="Notices could not be loaded." /> : null}
          {state === "ready" && notices.length === 0 ? (
            <EmptyInline label="No notices published yet." />
          ) : null}
          <div className="grid gap-2.5 lg:grid-cols-2">
            {notices.map((notice) => (
              <div
                className="flex items-start gap-3 rounded-2xl border border-border/70 p-3.5 transition duration-200 hover:-translate-y-0.5 hover:shadow-md"
                key={notice.id}
              >
                <span
                  className={`flex size-9 shrink-0 items-center justify-center rounded-full ${
                    notice.isUrgent
                      ? "bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400"
                      : "bg-role-team-soft text-role-team"
                  }`}
                >
                  {notice.isUrgent ? (
                    <AlertTriangle className="size-[17px]" />
                  ) : (
                    <Megaphone className="size-[17px]" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[13.5px] font-bold text-foreground">
                      {notice.title}
                    </p>
                    {notice.isUrgent ? <SoftBadge tone="amber">Urgent</SoftBadge> : null}
                    <SoftBadge tone="slate">{notice.category}</SoftBadge>
                  </div>
                  <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
                    {notice.content}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>

      </div>

    </div>
  );
});
