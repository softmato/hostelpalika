"use client";

import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { addBsMonths, currentBsPeriod, formatBsPeriod, formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";

import React, { useState } from "react";
import { AlertTriangle, BarChart3, BedDouble, Download, Percent, Wallet } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ExportMenu } from "@/components/export-menu";
import { EmptyState, LoadingRows, Panel, RefreshButton, StatusBadge } from "@/app/_components/shared-ui";
import { downloadFile } from "@/lib/downloads/downloader";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import {
  Breakdown,
  CollectionChart,
  DataTable,
  StatTile,
  money,
  type CountMap,
  type MonthlyPoint,
} from "./report-widgets";
import {
  HostelAdminAttendanceAnalyticsPanel,
  HostelAdminFoodAnalyticsPanel,
} from "./hostel-admin-operations-analytics";
import { Message } from "./portal-shared";
import { PageHeader } from "./core-portal-shared";

const HOSTEL_ADMIN_REPORT_EXPORT = "/api/v1/hostel-admin/reports/export";

const REPORT_EXPORTS = [
  { id: "payments", label: "Rent by month" },
  { id: "residents", label: "New residents" },
  { id: "complaints", label: "Complaints" },
  { id: "occupancy", label: "Beds (today)" },
];

type Overview = {
  overview: {
    complaints: {
      averageResolutionDays: number | null;
      byCategory: CountMap;
      byStatus: CountMap;
      open: number;
      resolved: number;
      slaBreached: number;
      total: number;
    };
    food: { averageRating: number | null; feedbackCount: number };
    generatedAt: string;
    inquiries: {
      byStatus: CountMap;
      conversionRate: number;
      converted: number;
      total: number;
    };
    maintenance: {
      byCategory: CountMap;
      byStatus: CountMap;
      completed: number;
      open: number;
      total: number;
    };
    months: string[];
    nightStatus: CountMap;
    occupancy: {
      byStatus: CountMap;
      occupancyRate: number;
      occupiedBeds: number;
      residents: number;
      totalBeds: number;
      vacantBeds: number;
    };
    payments: {
      byMethod: CountMap;
      byStatus: CountMap;
      collectionRate: number;
      monthly: MonthlyPoint[];
      outstanding: number;
      pendingProofs: number;
      recent: Array<{
        dueAmount: number;
        dueDate: string | null;
        id: string;
        method: string;
        month: string;
        paidAmount: number;
        paidDate: string | null;
        residentName: string;
        roomType: string;
        status: string;
      }>;
      selectedMonth: {
        collectionRate: number;
        month: string;
        outstanding: number;
        totalDue: number;
        totalPaid: number;
      };
      totalDue: number;
      totalPaid: number;
    };
    referrals: {
      byStatus: CountMap;
      joined: number;
      rewardApprovedAmount: number;
      rewardPaidAmount: number;
      rewardTotalAmount: number;
      total: number;
    };
    visibility: {
      publicViewsLast30Days: number;
      totalPublicViews: number;
      uniquePublicVisitors: number;
    };
  };
};

function shortDate(value: string | null) {
  return value
    ? formatHostelDate(value)
    : "—";
}

/** `2083-05` reads "Bhadra 2083"; a bill of no month is a one-off. */
function monthLabel(month: string | null | undefined) {
  return month ? formatBsPeriod(month).replace(/ BS$/, "") || month : "One-off";
}

function days(value: number) {
  return `${value} ${value === 1 ? "day" : "days"}`;
}

function rateTone(rate: number) {
  if (rate >= 85) return "good" as const;
  if (rate >= 60) return "warn" as const;
  return "bad" as const;
}

export const HostelAdminReportsPageContent = React.memo(
  function HostelAdminReportsPageContent() {
    const [month, setMonth] = useState("");
    const resource = usePortalResource<Overview>(
      hostelAdminEndpoints.reportsOverview(month || undefined),
      { errorMessage: "Could not load reports." },
    );

    const data = resource.data?.overview ?? null;
    // The last twelve months from today, newest first. Not the payload's own
    // list: that one ends at the chosen month, so it could not lead back.
    const thisMonth = currentBsPeriod();
    const pickerMonths = Array.from({ length: 12 }, (_, index) => addBsMonths(thisMonth, -index));

    if (resource.state === "loading" && !data) {
      return (
        <div className="mx-auto max-w-[1448px] space-y-5">
          <PageHeader
            description="How your hostel is doing."
            icon={BarChart3}
            title="Reports"
          />
          <Panel>
            <LoadingRows />
          </Panel>
        </div>
      );
    }

    if (!data) {
      return (
        <div className="mx-auto max-w-[1448px] space-y-5">
          <PageHeader
            description="How your hostel is doing."
            icon={BarChart3}
            title="Reports"
          />
          <Panel>
            <EmptyState
              action={<RefreshButton onClick={resource.refresh} />}
              glyph="bar-chart"
              label={resource.message || "Reports could not be loaded."}
            />
          </Panel>
        </div>
      );
    }

    const {
      complaints,
      food,
      inquiries,
      maintenance,
      occupancy,
      payments,
      referrals,
      visibility,
    } = data;
    const selected = payments.selectedMonth;
    // A new hostel: one line that says so, not a wall of zeros.
    const nothingYet =
      occupancy.residents === 0 &&
      payments.totalDue === 0 &&
      payments.recent.length === 0 &&
      complaints.total === 0 &&
      maintenance.total === 0;

    return (
      <div className="mx-auto max-w-[1448px] space-y-5">
        <PageHeader
          action={
            <>
              <select
                aria-label="Report month"
                className="h-9 rounded-xl border border-input bg-input/30 px-3 text-[13px] text-foreground outline-none"
                onChange={(event) => setMonth(event.target.value === thisMonth ? "" : event.target.value)}
                value={month || thisMonth}
              >
                {pickerMonths.map((option) => (
                  <option key={option} value={option}>
                    {monthLabel(option)}
                  </option>
                ))}
              </select>
              <Button
                className="h-9 gap-2 rounded-xl"
                onClick={() => {
                  const period = month || thisMonth;

                  void downloadFile({
                    fileName: `performance-${period}.pdf`,
                    label: `${monthLabel(period)} report`,
                    mimeType: "application/pdf",
                    scope: "hostel-admin-reports",
                    url: `/api/v1/hostel-admin/reports/performance/pdf?month=${period}`,
                  });
                }}
                type="button"
              >
                <Download className="size-4" />
                Monthly report
              </Button>
              {/* Aggregates only — no CSV here carries a resident's name or phone. */}
              {/*
                Buttons, not links. An `<a href>` to an API route gives no feedback at
                all until the browser's own download chip appears — several silent
                seconds on a slow query — and it *navigates* on failure, so an expired
                session answered "download my report" with a raw JSON body rendered as
                a page. `downloadFile` streams it with a live row in the global
                toaster and keeps a failure on the page as a toast.
              */}
              <ExportMenu
                choices={REPORT_EXPORTS}
                label="Lists"
                onExport={({ choice, format, months }) =>
                  void downloadFile({
                    fileName: `${choice}-report.${format}`,
                    label: REPORT_EXPORTS.find((entry) => entry.id === choice)?.label ?? "Report",
                    mimeType: format === "pdf" ? "application/pdf" : "text/csv",
                    scope: "hostel-admin-reports",
                    url: `${HOSTEL_ADMIN_REPORT_EXPORT}?report=${choice}&format=${format}&months=${months}`,
                  })
                }
                ranges
              />
            </>
          }
          description="How your hostel is doing."
          icon={BarChart3}
          title="Reports"
        />
        <Message value={resource.message} />

        {nothingYet ? (
          <Panel>
            <EmptyState glyph="bar-chart" label="No figures yet. Add residents and send the first bill." />
          </Panel>
        ) : (
          <>
        {/* ---- How the hostel is doing: money, people, problems ---- */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile
            hint={
              payments.pendingProofs > 0
                ? `${payments.pendingProofs} ${payments.pendingProofs === 1 ? "payment" : "payments"} to check`
                : "All months"
            }
            icon={Wallet}
            label="Still owed"
            tone={payments.outstanding > 0 ? "warn" : "good"}
            value={money(payments.outstanding)}
          />
          <StatTile
            hint={`${money(payments.totalPaid)} of ${money(payments.totalDue)}`}
            icon={Percent}
            label="Rent collected"
            tone={rateTone(payments.collectionRate)}
            value={`${payments.collectionRate}%`}
          />
          <StatTile
            hint={`${occupancy.occupiedBeds} of ${occupancy.totalBeds} beds`}
            icon={BedDouble}
            label="Beds full"
            tone={rateTone(occupancy.occupancyRate)}
            value={`${occupancy.occupancyRate}%`}
          />
          <StatTile
            hint={`Complaints ${complaints.open}, repairs ${maintenance.open}`}
            icon={AlertTriangle}
            label="Open problems"
            tone={complaints.slaBreached > 0 ? "bad" : "default"}
            value={complaints.open + maintenance.open}
          />
        </div>

        {/* ---- Payments: sourced from the Payment ledger the Payments tab writes ---- */}
        <Panel title="Rent">
          <div className="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
            {/* Billed vs collected per month, taken from the payment records
                residents and admins have actually settled. */}
            <div>
              <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Billed and collected
              </p>
              <CollectionChart points={payments.monthly} />
            </div>
            <div className="grid content-start gap-5">
              <p className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{monthLabel(selected.month)}</span>
                {" · "}
                {money(selected.totalPaid)} of {money(selected.totalDue)} collected ({selected.collectionRate}%)
              </p>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Bills
                </p>
                <Breakdown emptyLabel="No bills yet."
                glyph="receipt" map={payments.byStatus} />
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Paid by
                </p>
                <Breakdown emptyLabel="No payments yet."
                glyph="card" map={payments.byMethod} />
              </div>
            </div>
          </div>
          <details className="group mt-5 border-t border-border pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground">
              Latest bills
              <span className="text-[11px] normal-case group-open:hidden">Show</span>
              <span className="hidden text-[11px] normal-case group-open:inline">Hide</span>
            </summary>
            <div className="mt-3">
            <DataTable
              columns={["Resident", "Month", "Billed", "Paid", "Paid by", "Pay by", "Status"]}
              emptyLabel="No payments recorded yet."
              rows={payments.recent.map((row) => [
                <span key="name">
                  {row.residentName}
                  <span className="block text-xs text-muted-foreground">
                    {roomTypeLabel(row.roomType)}
                  </span>
                </span>,
                monthLabel(row.month),
                money(row.dueAmount),
                money(row.paidAmount),
                row.method ? <span className="capitalize" key="method">{row.method.replaceAll("_", " ").toLowerCase()}</span> : "—",
                shortDate(row.dueDate),
                <StatusBadge key="status">{row.status}</StatusBadge>,
              ])}
            />
            </div>
          </details>
        </Panel>

        {/* ---- Service-by-service reports ---- */}
        <div className="grid gap-5 xl:grid-cols-3">
          <Panel title="Complaints">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile label="Total" value={complaints.total} />
              <StatTile
                label="Open"
                tone={complaints.open > 0 ? "warn" : "good"}
                value={complaints.open}
              />
              <StatTile
                label="Past due"
                tone={complaints.slaBreached > 0 ? "bad" : "good"}
                value={complaints.slaBreached}
              />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Time to fix:{" "}
              <span className="font-semibold text-foreground">
                {complaints.averageResolutionDays === null
                  ? "none fixed yet"
                  : `${days(complaints.averageResolutionDays)} on average`}
              </span>
            </p>
            <div className="mt-4 grid gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  By status
                </p>
                <Breakdown emptyLabel="No complaints yet." map={complaints.byStatus} glyph="chatbox-alert" />
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  By type
                </p>
                <Breakdown emptyLabel="No complaints yet." map={complaints.byCategory} glyph="flag" />
              </div>
            </div>
          </Panel>

          <Panel title="Repairs">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile label="Total" value={maintenance.total} />
              <StatTile
                label="Open"
                tone={maintenance.open > 0 ? "warn" : "good"}
                value={maintenance.open}
              />
              <StatTile label="Fixed" tone="good" value={maintenance.completed} />
            </div>
            <div className="mt-4 grid gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  By status
                </p>
                <Breakdown emptyLabel="No repairs yet." map={maintenance.byStatus} glyph="build" />
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  By type
                </p>
                <Breakdown emptyLabel="No repairs yet." map={maintenance.byCategory} glyph="hammer" />
              </div>
            </div>
          </Panel>

          <Panel title="Residents and food">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile label="Residents" value={occupancy.residents} />
              <StatTile label="Empty beds" value={occupancy.vacantBeds} />
              <StatTile
                hint={`${food.feedbackCount} ${food.feedbackCount === 1 ? "answer" : "answers"}`}
                label="Food rating"
                tone={
                  food.averageRating === null
                    ? "default"
                    : food.averageRating >= 4
                      ? "good"
                      : food.averageRating >= 3
                        ? "warn"
                        : "bad"
                }
                value={food.averageRating === null ? "—" : `${food.averageRating}/5`}
              />
            </div>
            <div className="mt-4 grid gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Resident status
                </p>
                <Breakdown emptyLabel="No residents yet."
                glyph="people" map={occupancy.byStatus} />
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Nights
                </p>
                <Breakdown
                  emptyLabel="No night answers yet."
                  glyph="moon"
                  map={data.nightStatus}
                />
              </div>
            </div>
          </Panel>
        </div>

        {/* ---- Growth ---- */}
        <div className="grid gap-5 xl:grid-cols-3">
          <Panel title="Inquiries">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile label="Total" value={inquiries.total} />
              <StatTile label="Checked in" tone="good" value={inquiries.converted} />
              <StatTile
                label="Share"
                tone={rateTone(inquiries.conversionRate)}
                value={`${inquiries.conversionRate}%`}
              />
            </div>
            <div className="mt-4">
              <Breakdown emptyLabel="No inquiries yet."
                glyph="chatbubbles" map={inquiries.byStatus} />
            </div>
          </Panel>

          <Panel title="Referrals">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile label="Total" value={referrals.total} />
              <StatTile label="Joined" tone="good" value={referrals.joined} />
              <StatTile
                hint={`${money(referrals.rewardPaidAmount)} paid out`}
                label="Rewards"
                value={money(referrals.rewardTotalAmount)}
              />
            </div>
            <div className="mt-4">
              <Breakdown emptyLabel="No referrals yet."
                glyph="gift" map={referrals.byStatus} />
            </div>
          </Panel>

          <Panel title="Public listing">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile label="Last 30 days" value={visibility.publicViewsLast30Days} />
              <StatTile label="All views" value={visibility.totalPublicViews} />
              <StatTile label="Visitors" value={visibility.uniquePublicVisitors} />
            </div>
          </Panel>
        </div>

        {/* Fetched separately so a hostel with no cook portal or no location
            tracking still gets the rest of the page. */}
        <HostelAdminFoodAnalyticsPanel />
        <HostelAdminAttendanceAnalyticsPanel />
          </>
        )}

        <p className="text-center text-xs text-muted-foreground">
          Figures as of {formatHostelDateTime(data.generatedAt)}
        </p>
      </div>
    );
  },
);
