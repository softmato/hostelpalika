"use client";

import { Megaphone, Send } from "@/components/icons";
import { memo, useState } from "react";

import { PortalPageHeader, RoleButton } from "@/app/_components/portal-dashboard-ui";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";

import { HostelAdminNoticeBoard } from "./hostel-admin-notice-board";
import { HostelAdminNoticePushes } from "./hostel-admin-notice-pushes";
import { HostelAdminNotificationsPageContent } from "./hostel-admin-notifications-page";

export const HostelAdminNoticesPage = memo(function HostelAdminNoticesPage() {
  // Bumped by the header buttons; each section opens its own composer.
  const [newNotice, setNewNotice] = useState(0);
  const [newMessage, setNewMessage] = useState(0);
  const workspaceHref = useWorkspaceHref();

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
      <HostelAdminNoticePushes composeKey={newNotice} />
      <HostelAdminNotificationsPageContent composeKey={newMessage} />

      <HostelAdminNoticeBoard />
    </div>
  );
});
