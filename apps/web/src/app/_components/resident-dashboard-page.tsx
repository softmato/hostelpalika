"use client";

import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { WalletCards } from "@/components/icons";
import { Glyph } from "@/components/glyph";
import Link from "next/link";
import { memo } from "react";

import { currency, EmptyState } from "@/app/_components/shared-ui";
import { monthLabel } from "@/lib/format-month";
import { usePortalResource } from "@/lib/portal-query";
import { residentEndpoints } from "@/lib/resident-endpoints";
import { cn } from "@/lib/utils";
import {
  AmountCard,
  CardSkeletons,
  MealTile,
  NoticeCard,
  SectionTitle,
  TileGrid,
} from "./daily-portal-ui";
import { ResidentQuestionCallCard } from "./resident-questioncall-card";
import { type ResidentDashboard, Message } from "./resident-shared";
import {
  EmptyInline,
  PortalPageHeader,
  RoleButton,
  ViewAllLink,
} from "./portal-dashboard-ui";

/*
 * What tonight's answer says, in words a resident would use. This used to print
 * `titleCase(status)`, which turned SOS_TRIGGERED into a neutral "Sos triggered"
 * and NOT_VERIFIED into "Not verified" — the one state that is an emergency
 * looked exactly like the quiet ones.
 */
const NIGHT_STATUS: Record<string, { label: string; tone: string }> = {
  INSIDE_HOSTEL: { label: "In the hostel", tone: "bg-role-team-soft text-role-team" },
  MARKED_SAFE: { label: "Marked safe", tone: "bg-role-team-soft text-role-team" },
  NOT_VERIFIED: { label: "Not answered", tone: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" },
  OUTSIDE_HOSTEL: { label: "Out tonight", tone: "bg-muted text-foreground" },
  SOS_TRIGGERED: { label: "SOS sent", tone: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" },
};

const ROW =
  "flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary";

export const ResidentDashboardPageContent = memo(function ResidentDashboardPageContent() {
  const dashboardResource = usePortalResource<{ dashboard: ResidentDashboard }>(
    residentEndpoints.dashboard,
    { errorMessage: "Could not load dashboard." },
  );

  const dashboard = dashboardResource.data?.dashboard ?? null;
  const state = dashboardResource.state;
  const message = dashboardResource.message;

  const firstName = dashboard?.resident.firstName ?? "Resident";
  const unreadNotices = dashboard?.notices.filter((notice) => !notice.isRead).length ?? 0;
  const latestPayment = dashboard?.feeStatus.latestPayment;
  /*
   * The invoice the amount card is actually about.
   *
   * That card pairs `feeStatus.dueAmount` — the total across every unpaid
   * invoice — with a month and a due date, and both of those used to come from
   * `latestPayment`, which is the invoice due *furthest in the future*, settled
   * ones included. A resident two months behind was shown their whole debt under
   * next month's due date. `nextDue` is the earliest unsettled one; it falls
   * back only when there is nothing unsettled to point at.
   */
  const night = NIGHT_STATUS[dashboard?.nightStatus.status ?? ""] ?? NIGHT_STATUS.NOT_VERIFIED!;
  const nextDue = dashboard?.feeStatus.nextDue ?? latestPayment;
  const dueAmount = dashboard?.feeStatus.dueAmount ?? 0;
  const hostel = dashboard?.hostel;
  const checkedAt = dashboard?.nightStatus.checkedAt;

  return (
    <div className="mx-auto max-w-[1448px] space-y-5">
      <PortalPageHeader
        description={
          [hostel?.name, roomTypeLabel(dashboard?.accommodation.roomType)].filter(Boolean).join(" · ") || "Your hostel today."
        }
        title={`Hi, ${firstName}`}
      />
      <Message value={message} />
      {state === "loading" ? <CardSkeletons /> : null}
      {state === "error" ? <EmptyState label="Dashboard could not be loaded." /> : null}

      {dashboard ? (
        <>
          {/* What a resident opens this page for: what they owe, then tonight and
              who to call. Every other page is a row in the sidebar. */}
          <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
            <AmountCard
              action={
                dueAmount > 0 ? (
                  <RoleButton asChild className="h-11 px-5 text-[14px]" tone="team">
                    <Link href="/resident/payments">
                      <WalletCards className="size-4" />
                      Pay now
                    </Link>
                  </RoleButton>
                ) : undefined
              }
              amount={dueAmount}
              dueDate={nextDue?.dueDate}
              label={dueAmount > 0 ? "You owe" : "All paid"}
              note={
                dueAmount > 0
                  ? [
                      dashboard.feeStatus.unpaidCount > 1
                        ? `${dashboard.feeStatus.unpaidCount} unpaid bills`
                        : nextDue?.month
                          ? monthLabel(nextDue.month)
                          : null,
                      dashboard.feeStatus.pendingProofs > 0
                        ? `${dashboard.feeStatus.pendingProofs} payment awaiting confirmation`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : latestPayment?.month
                    ? `Last paid: ${monthLabel(latestPayment.month)} · ${currency(latestPayment.paidAmount)}`
                    : null
              }
            />
            <section className="divide-y divide-border/70 self-start overflow-hidden rounded-2xl border border-border/70 bg-card">
              <Link className={ROW} href="/resident/night-status">
                <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", night.tone)}>
                  <Glyph className="size-5" name="moon" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-foreground">Tonight: {night.label}</span>
                  <span className="block truncate text-[12.5px] text-muted-foreground">
                    {checkedAt
                      ? `Checked ${new Date(checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                      : "Answer the check-in when it arrives"}
                  </span>
                </span>
                <Glyph className="size-4 shrink-0 text-muted-foreground" name="chevron-forward" />
              </Link>
              {hostel?.contact?.phone ? (
                <a className={ROW} href={`tel:${hostel.contact.phone}`}>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-role-team-soft text-role-team">
                    <Glyph className="size-5" name="call" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-foreground">Call your hostel</span>
                    <span className="block truncate text-[12.5px] text-muted-foreground tabular-nums">{hostel.contact.phone}</span>
                  </span>
                </a>
              ) : null}
              <ResidentQuestionCallCard />
            </section>
          </div>

          {/* Phones only: from `md` up the sidebar beside this page is the same menu. */}
          <div className="md:hidden">
            <TileGrid
              items={[
                { glyph: "card", href: "/resident/payments", label: "Payments" },
                { glyph: "restaurant", href: "/resident/food", label: "Food" },
                { badge: unreadNotices, glyph: "megaphone", href: "/resident/notices", label: "Notices" },
                {
                  badge: dashboard.complaints.openCount,
                  glyph: "chatbox-alert",
                  href: "/resident/complaints",
                  label: "Complaints",
                },
                { glyph: "receipt", href: "/resident/khata", label: "Khata" },
                { glyph: "siren", href: "/resident/sos", label: "SOS" },
              ]}
            />
          </div>

          <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
            <div className="space-y-3">
              <SectionTitle action={<ViewAllLink href="/resident/food" label="Full menu" tone="team" />}>
                Today&apos;s meals
              </SectionTitle>
              {dashboard.foodMenu.length === 0 ? (
                <EmptyInline label="No menu posted today." />
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {dashboard.foodMenu.map((menu) => (
                    <MealTile
                      items={menu.items}
                      key={menu.mealType}
                      mealType={menu.mealType}
                      timing={menu.timing}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-3">
              <SectionTitle action={<ViewAllLink href="/resident/notices" tone="team" />}>
                Notices
              </SectionTitle>
              {dashboard.notices.length === 0 ? (
                <EmptyInline label="No notices." />
              ) : (
                <div className="grid gap-3">
                  {dashboard.notices.slice(0, 2).map((notice) => (
                    <NoticeCard
                      content={notice.content}
                      date={notice.publishedAt}
                      isNew={!notice.isRead}
                      isUrgent={notice.isUrgent}
                      key={notice.id}
                      title={notice.title}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
});
