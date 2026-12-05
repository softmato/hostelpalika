import { addBsMonths } from "@hostel/calendar/bs";
import { Glyph } from "@/components/ui/glyph";
import type { AdminLedger } from "@/lib/admin-api";
import {
  monthlyTotals,
  splitTotals,
  statementCredits,
} from "@/lib/hostel-statement";
import { ListingArt } from "@/components/listing-art";
import { router } from "expo-router";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Chip, FactRow, StatTile } from "@/components/ui/layout";
import { Meter } from "@/components/ui/meter";
import { Money } from "@/components/ui/money";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetRow } from "@/components/ui/sheet";

import {
  Skeleton,
  SkeletonCard,
  SkeletonTiles,
} from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import {
  type MonthCompare,
  type PerformanceReport,
  REPORT_EXPORTS,
  type ReportExport,
  overallPdfPath,
  performanceReportPdfPath,
  statementPdfPath,
} from "@/lib/admin-manage-api";
import { branchesFromMain } from "@/components/hostel-switcher";
import { type AdminReportsData, adminQuery } from "@/lib/admin-queries";
import { API_BASE_URL } from "@/lib/api";
import { readApiError } from "@/lib/api-contract";
import { DownloadSheet, spanPeriods } from "@/components/manage/download-sheet";
import { downloadToDevice } from "@/lib/documents";
import { formatMoney, humanizeEnum } from "@/lib/format";
import { toastError } from "@/lib/toast";

/** How far back a download reaches, in BS months counting this one; "0" is everything. */
const EXPORT_MONTHS = [
  { label: "1 mo", value: "1" },
  { label: "3 mo", value: "3" },
  { label: "6 mo", value: "6" },
  { label: "1 yr", value: "12" },
  { label: "All", value: "0" },
] as const;
type ExportMonths = (typeof EXPORT_MONTHS)[number]["value"];

const EXPORT_FORMATS = [
  { label: "PDF", value: "pdf" },
  { label: "CSV", value: "csv" },
] as const;

/** Main hostel only: which hostels a download covers. */
const SCOPES = [
  { label: "This hostel", value: "this" },
  { label: "All branches", value: "all" },
  { label: "Choose", value: "pick" },
] as const;
type Scope = (typeof SCOPES)[number]["value"];

/** Monthly performance with exports beside the reporting period. */

/** How far the month card rides up onto the painted bar. */
const STRADDLE = 26;

const LIFT = {
  elevation: 8,
  shadowColor: "#000000",
  shadowOffset: { height: 6, width: 0 },
  shadowOpacity: 0.13,
  shadowRadius: 16,
} as const;

type SheetName = "exports" | "month" | "food" | "night" | "pdf" | null;

/** `1110` → `18:30`. The analytics service reports minutes since midnight. */
function clockTime(minutes: number | null) {
  if (minutes === null) {
    return "—";
  }

  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function delayLabel(minutes: number | null) {
  if (minutes === null) {
    return "No timing set";
  }

  if (minutes === 0) {
    return "On time";
  }

  return minutes > 0 ? `${minutes} min late` : `${Math.abs(minutes)} min early`;
}

function rateTone(
  rate: number | null,
): "danger" | "neutral" | "success" | "warning" {
  if (rate === null) {
    return "neutral";
  }

  if (rate >= 85) {
    return "success";
  }

  return rate >= 60 ? "warning" : "danger";
}

/** `1 bed`, `4 beds`. */
function plural(value: number, noun: string) {
  return `${value.toLocaleString("en-IN")} ${noun}${value === 1 ? "" : "s"}`;
}

function percent(rate: number | null) {
  return rate === null ? "—" : `${Math.round(rate)}%`;
}

/** `+20% vs Shrawan` — the line under a listing figure. */
function changeLine({ current, previous }: MonthCompare, previousName: string) {
  if (previous === 0) {
    return current === 0
      ? `None in ${previousName} either`
      : `None in ${previousName}`;
  }

  const delta = Math.round(((current - previous) / previous) * 100);

  return delta === 0
    ? `Same as ${previousName}`
    : `${delta > 0 ? "+" : ""}${delta}% vs ${previousName}`;
}

/* -------------------------------------------------------------------------- */
/* Header                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The month this report is about, and the button that downloads it.
 *
 * On the bar's edge because it is what everything under it depends on: change
 * the month and every figure below changes with it, and the PDF is of this
 * month. Putting Download beside the month rather than at the foot of a long
 * scroll is so the answer to "can I get this as a file" is visible on arrival.
 */
function MonthCard({
  caption,
  downloading,
  label,
  onDownload,
  onPick,
}: {
  caption: string;
  downloading: boolean;
  /** `null` while the report has not arrived — the card draws skeletons. */
  label: string | null;
  onDownload: () => void;
  onPick: () => void;
}) {
  const { colors } = useAppTheme();

  return (
    <View className="px-5" style={{ marginTop: -STRADDLE }}>
      <View
        className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3"
        style={LIFT}
      >
        <Pressable
          accessibilityHint="Choose another month"
          accessibilityLabel={label ? `Report for ${label}` : "Report month"}
          accessibilityRole="button"
          className="flex-1 flex-row items-center gap-3 active:opacity-70"
          disabled={label === null}
          onPress={onPick}
        >
          <View className="h-10 w-10 items-center justify-center rounded-2xl bg-brand-soft">
            <Glyph
              color={colors.primary}
              name="calendar"
              size={18}
            />
          </View>

          {label === null ? (
            <View className="flex-1 gap-1.5">
              <Skeleton height={14} width="60%" />
              <Skeleton height={10} width="40%" />
            </View>
          ) : (
            <View className="flex-1">
              <View className="flex-row items-center gap-1">
                <Text className="shrink" numberOfLines={1} variant="subtitle">
                  {label}
                </Text>
                <Glyph
                  color={colors.mutedForeground}
                  name="chevron-down"
                  size={14}
                />
              </View>
              <Text numberOfLines={1} variant="caption">
                {caption}
              </Text>
            </View>
          )}
        </Pressable>

        <Button
          disabled={label === null}
          icon="download"
          label="PDF"
          loading={downloading}
          onPress={onDownload}
          size="sm"
        />
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Rent                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Billed against collected, six months, the selected one last.
 *
 * Six equal columns rather than a scroller: six months always fit a phone, and
 * a strip that scrolls sideways hides the month the owner picked off the edge.
 * Plain `View`s with percentage heights — twelve bars is layout, not charting.
 */
function TrendBars({
  trend,
}: {
  trend: PerformanceReport["finance"]["trend"];
}) {
  const dates = useDates();
  const peak = Math.max(
    0,
    ...trend.map((point) => Math.max(point.billed, point.collected)),
  );

  if (peak === 0) {
    return <Text variant="muted">Nothing was billed in these six months.</Text>;
  }

  return (
    <View className="gap-3">
      <View className="flex-row">
        {trend.map((point, index) => {
          const selected = index === trend.length - 1;

          return (
            <View
              accessibilityLabel={`${dates.period(point.month)}: ${formatMoney(point.collected)} of ${formatMoney(point.billed)}`}
              className="flex-1 items-center gap-1.5"
              key={point.month}
            >
              <View className="h-24 flex-row items-end gap-1">
                <View
                  className="w-2.5 rounded-t bg-muted"
                  style={{
                    height: `${Math.max(2, (point.billed / peak) * 100)}%`,
                  }}
                />
                <View
                  className={`w-2.5 rounded-t ${selected ? "bg-primary" : "bg-primary/50"}`}
                  style={{
                    height: `${Math.max(2, (Math.min(point.collected, peak) / peak) * 100)}%`,
                  }}
                />
              </View>
              <Text
                className={`text-[10px] ${selected ? "font-semibold text-foreground" : "text-muted-foreground"}`}
                numberOfLines={1}
                variant={null}
              >
                {dates.periodMonth(point.month)}
              </Text>
            </View>
          );
        })}
      </View>

      <View className="flex-row items-center gap-4">
        <View className="flex-row items-center gap-1.5">
          <View className="h-2.5 w-2.5 rounded-sm bg-muted" />
          <Text variant="caption">Billed</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View className="h-2.5 w-2.5 rounded-sm bg-primary" />
          <Text variant="caption">Collected</Text>
        </View>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Loading                                                                    */
/* -------------------------------------------------------------------------- */

const MONTHS_SHOWN = 6;

function MonthRow({
  label,
  mixed,
  money,
  onPress,
  selected,
}: {
  label: string;
  /** Whether expenses are on the ledger — a warden's has credits only. */
  mixed: boolean;
  money: { in: number; out: number };
  onPress?: () => void;
  selected: boolean;
}) {
  const { colors } = useAppTheme();
  const net = money.in - money.out;

  return (
    <Pressable
      accessibilityLabel={`${label}: ${formatMoney(money.in)} in${mixed ? `, ${formatMoney(money.out)} out` : ""}`}
      accessibilityRole={onPress ? "button" : undefined}
      className="flex-row items-center gap-3 py-3 active:opacity-70"
      disabled={!onPress}
      onPress={onPress}
    >
      <View
        className={`h-9 w-9 items-center justify-center rounded-xl ${selected ? "bg-primary" : "bg-brand-soft"}`}
      >
        <Glyph
          color={selected ? colors.primaryForeground : colors.primary}
          name="calendar"
          size={16}
        />
      </View>
      <View className="flex-1 gap-0.5">
        <Text numberOfLines={1} variant="label">
          {label}
        </Text>
        <View className="flex-row flex-wrap items-center gap-x-3">
          <Text className="font-amount tabular-nums text-xs font-semibold text-success">{`↑ ${formatMoney(money.in)}`}</Text>
          {mixed ? (
            <Text className="font-amount tabular-nums text-xs font-semibold text-destructive">{`↓ ${formatMoney(money.out)}`}</Text>
          ) : null}
        </View>
      </View>
      {mixed ? (
        <Money tone={net < 0 ? "debit" : "default"} value={Math.abs(net)} />
      ) : null}
      {onPress ? (
        <Glyph
          color={colors.mutedForeground}
          name="chevron-forward"
          size={16}
        />
      ) : null}
    </Pressable>
  );
}

function ReportsSkeleton() {
  return (
    <View className="gap-5 pt-2">
      <SkeletonCard rows={3} />
      <SkeletonCard rows={4} />
      <SkeletonTiles columns={3} />
      <SkeletonTiles columns={2} />
    </View>
  );
}

function Section({
  children,
  subtitle,
  title,
}: {
  children: ReactNode;
  subtitle?: string;
  title: string;
}) {
  return (
    <View>
      <SectionHeader subtitle={subtitle} title={title} />
      {children}
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Screen                                                                     */
/* -------------------------------------------------------------------------- */

export default function ManageReportsScreen() {
  const dates = useDates();
  const { colors } = useAppTheme();
  const [month, setMonth] = useState("");
  const [sheet, setSheet] = useState<SheetName>(null);
  const [downloading, setDownloading] = useState(false);
  const [exporting, setExporting] = useState<ReportExport | "">("");
  const [exportFormat, setExportFormat] = useState<"pdf" | "csv">("pdf");
  const [exportMonths, setExportMonths] = useState<ExportMonths>("6");
  const hostels = useMemo(() => branchesFromMain(), []);
  const [scope, setScope] = useState<Scope>("this");
  const [picked, setPicked] = useState<string[]>([]);
  const many = hostels.length > 1 && scope !== "this";

  /** Several hostels in one PDF (the all-branches document), one month. */
  const downloadBranches = useCallback(
    async (kind: "report" | "statement", period: string) => {
      const ids = scope === "pick" ? picked : undefined;
      if (ids && ids.length === 0) {
        toastError("Pick a hostel", "Choose at least one hostel to include.");
        return;
      }
      setDownloading(true);
      try {
        await downloadToDevice({
          extension: "pdf",
          fileName: `branches-${kind}-${period}`,
          label: `${dates.period(period)} ${kind} · ${ids ? `${ids.length} hostels` : "all branches"}`,
          mimeType: "application/pdf",
          url: `${API_BASE_URL}${overallPdfPath(kind, period, ids)}`,
        });
      } catch (error) {
        toastError("Could not download", readApiError(error, "The download did not finish."));
      } finally {
        setDownloading(false);
      }
    },
    [dates, picked, scope],
  );

  const query = adminQuery.reports(month);
  const reports = useResource<AdminReportsData>(query.load, {
    cacheKey: query.key,
    topics: query.topics,
  });

  const ledgerQuery = adminQuery.ledger();
  const ledger = useResource<AdminLedger>(ledgerQuery.load, {
    cacheKey: ledgerQuery.key,
    topics: ledgerQuery.topics,
  });
  const [allMonths, setAllMonths] = useState(false);
  const ledgerRows = useMemo(
    () => statementCredits(ledger.data),
    [ledger.data],
  );
  const overall = useMemo(() => splitTotals(ledgerRows), [ledgerRows]);
  const byMonth = useMemo(() => monthlyTotals(ledgerRows), [ledgerRows]);
  const mixed = ledger.data?.expenses != null;

  const report = reports.data?.report ?? null;
  const attendance = reports.data?.attendance ?? null;
  const foodTiming = reports.data?.food ?? null;

  const downloadPdf = useCallback(async () => {
    if (!report) {
      return;
    }

    setDownloading(true);

    try {
      // A download, not a share — `downloadToDevice` reports into the toaster
      // and the notification shade itself, so this state only stops a second tap.
      await downloadToDevice({
        extension: "pdf",
        fileName: `performance-${report.period.month}`,
        label: `${dates.period(report.period.month)} report`,
        mimeType: "application/pdf",
        url: `${API_BASE_URL}${performanceReportPdfPath(report.period.month)}`,
      });
    } catch (error) {
      toastError(
        "Could not download",
        readApiError(error, "The report did not download."),
      );
    } finally {
      setDownloading(false);
    }
  }, [dates, report]);

  /** The bank-style statement between two BS months, inclusive. */
  const downloadStatement = useCallback(
    async (from: string, to: string) => {
      setDownloading(true);

      try {
        await downloadToDevice({
          extension: "pdf",
          fileName:
            from === to ? `statement-${from}` : `statement-${from}-to-${to}`,
          label:
            from === to
              ? `${dates.period(from)} statement`
              : `${dates.period(from)} to ${dates.period(to)} statement`,
          mimeType: "application/pdf",
          url: `${API_BASE_URL}${statementPdfPath(from, to)}`,
        });
      } catch (error) {
        toastError(
          "Could not download",
          readApiError(error, "The statement did not download."),
        );
      } finally {
        setDownloading(false);
      }
    },
    [dates],
  );

  /** Every payment received over the last `months` BS months as a spreadsheet; `0` is everything. */
  const exportStatementCsv = useCallback(async (months: number) => {
    setDownloading(true);

    try {
      await downloadToDevice({
        extension: "csv",
        fileName: "payments-report",
        label: "Payments spreadsheet",
        mimeType: "text/csv",
        url: `${API_BASE_URL}/api/v1/hostel-admin/reports/export?report=payments&format=csv&months=${months}`,
      });
    } catch (error) {
      toastError("Could not export", readApiError(error, "The export did not download."));
    } finally {
      setDownloading(false);
    }
  }, []);

  const exportReport = useCallback(async (entry: ReportExport) => {
    setExporting(entry);

    try {
      await downloadToDevice({
        extension: exportFormat,
        fileName: `${entry}-report`,
        label: `${humanizeEnum(entry)} ${exportFormat === "pdf" ? "PDF" : "spreadsheet"}`,
        mimeType: exportFormat === "pdf" ? "application/pdf" : "text/csv",
        url: `${API_BASE_URL}/api/v1/hostel-admin/reports/export?report=${entry}&format=${exportFormat}&months=${exportMonths}`,
      });
    } catch (error) {
      toastError(
        "Could not export",
        readApiError(error, "The export did not download."),
      );
    } finally {
      setExporting("");
    }
  }, [exportFormat, exportMonths]);

  const header = (
    <View className="bg-background">
      <AppBar accent centerTitle showBack straddle={STRADDLE} title="Reports" />
      <MonthCard
        caption={report?.period.isCurrent ? "This month so far" : "Whole month"}
        downloading={downloading}
        label={report ? dates.period(report.period.month) : null}
        onDownload={() => setSheet("pdf")}
        onPick={() => setSheet("month")}
      />
      <View className="items-end px-5 pt-3">
        <Button
          label="Report tools"
          size="sm"
          variant="ghost"
          onPress={() => setSheet("exports")}
        />
      </View>
    </View>
  );

  if (reports.loading) {
    return (
      <Screen header={header} scroll>
        <ReportsSkeleton />
      </Screen>
    );
  }

  if (reports.error || !report) {
    return (
      <Screen header={header}>
        <ErrorState
          message={reports.error ?? "Reports could not be loaded."}
          onRetry={reports.reload}
        />
      </Screen>
    );
  }

  const { beds, finance, listing, residents } = report;
  const monthName = dates.periodMonth(report.period.month);
  const previousName = dates.periodMonth(report.period.previousMonth);

  return (
    <Screen
      header={header}
      onRefresh={() => {
        reports.refresh();
        ledger.refresh();
      }}
      refreshing={reports.refreshing}
      scroll
    >
      <View className="gap-6 pt-2">
        {/* ------------------------------------------------------------ rent */}
        <Section title="Rent">
          <View className="gap-3">
            <Card padding="p-5" className="gap-5">
              <View className="flex-row flex-wrap items-center justify-between gap-3">
                <Text variant="label">Collected in {monthName}</Text>
                <Badge
                  label={
                    finance.collectionRate === null
                      ? "Nothing billed"
                      : `${percent(finance.collectionRate)} collected`
                  }
                  tone={rateTone(finance.collectionRate)}
                />
              </View>
              <Text className="font-amount tabular-nums text-2xl font-semibold tracking-tight text-foreground">{formatMoney(finance.collected)}</Text>
              <Meter
                percent={finance.collectionRate}
                label={`of ${formatMoney(finance.billed)} billed`}
              />
              <View className="gap-2 rounded-2xl bg-muted p-4">
                <FactRow
                  label="Still to collect"
                  value={
                    <Money
                      owed={finance.outstanding > 0}
                      value={finance.outstanding}
                    />
                  }
                />
                <Text variant="caption">
                  {previousName}:{" "}
                  {finance.previous.collectionRate === null
                    ? "nothing billed"
                    : `${percent(finance.previous.collectionRate)} collected`}
                </Text>
              </View>
              <Button
                label={
                  finance.pendingProofs > 0
                    ? `Review ${plural(finance.pendingProofs, "payment")}`
                    : "Open finances"
                }
                onPress={() => router.push("/(admin)/money")}
                variant="outline"
              />
            </Card>

            <Card padding="p-5" className="gap-5">
              <Text variant="subtitle">Collection trend</Text>
              <TrendBars trend={finance.trend} />
            </Card>
          </View>
        </Section>

        {/* ------------------------------------------------------- residents */}
        <Section
          subtitle="Movement this month · occupancy now"
          title="Residents"
        >
          <View className="gap-3">
            <View className="flex-row gap-3">
              <StatTile
                icon="log-in"
                label="Moved in"
                tone={residents.movedIn > 0 ? "success" : "neutral"}
                trend={`in ${monthName}`}
                value={String(residents.movedIn)}
              />
              <StatTile
                icon="log-out"
                label="Moved out"
                tone="neutral"
                trend={`in ${monthName}`}
                value={String(residents.movedOut)}
              />
            </View>
            <Card padding="px-5 py-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="View rooms and occupancy"
                onPress={() => router.push("/manage/rooms")}
                className="py-3"
              >
                <View className="flex-row items-center justify-between gap-3">
                  <View className="flex-1 gap-1">
                    <Text variant="subtitle">Room occupancy</Text>
                    <Text variant="caption">
                      {plural(beds.vacant, "bed")} available now
                    </Text>
                  </View>
                  <Text className="text-lg font-semibold text-foreground">{percent(beds.occupancyRate)}</Text>
                  <Glyph
                    name="chevron-forward"
                    size={18}
                    color={colors.mutedForeground}
                  />
                </View>
              </Pressable>
            </Card>
          </View>
        </Section>

        {/* --------------------------------------------------------- listing */}
        <Section
          subtitle={`${monthName} against ${previousName}`}
          title="Public listing"
        >
          <View className="gap-4">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View listing inquiries"
              onPress={() => router.push("/manage/inquiries")}
              className="active:opacity-80"
            >
              <Card padding="p-5" className="flex-row items-center gap-4">
                <ListingArt />
                <View className="flex-1 gap-2">
                  <Text variant="subtitle">Turn visits into move-ins</Text>
                  <Text variant="caption">
                    {listing.inquiries.current} inquiries ·{" "}
                    {listing.inquiriesConverted} moved in
                  </Text>
                  <Text className="text-primary" variant="label">
                    View inquiries
                  </Text>
                </View>
                <Glyph
                  name="chevron-forward"
                  size={18}
                  color={colors.primary}
                />
              </Card>
            </Pressable>
            <View className="flex-row gap-3">
              <StatTile
                icon="search"
                label="Seen in search"
                trend={changeLine(listing.appearances, previousName)}
                value={listing.appearances.current.toLocaleString("en-IN")}
              />
              <StatTile
                icon="eye"
                label="Page views"
                trend={changeLine(listing.views, previousName)}
                value={listing.views.current.toLocaleString("en-IN")}
              />
            </View>
            <View className="flex-row gap-3">
              <StatTile
                icon="people"
                label="Visitors"
                trend={changeLine(listing.visitors, previousName)}
                value={listing.visitors.current.toLocaleString("en-IN")}
              />
              <StatTile
                icon="chatbubbles"
                label="Inquiries"
                onPress={() => router.push("/manage/inquiries")}
                tone="brand"
                trend={`${listing.inquiriesConverted} moved in`}
                value={String(listing.inquiries.current)}
              />
            </View>
            <Card>
              <FactRow
                label="Rating"
                value={
                  listing.rating.average === null
                    ? "No reviews yet"
                    : `★ ${listing.rating.average.toFixed(1)} · ${plural(listing.rating.total, "review")}`
                }
              />
            </Card>
          </View>
        </Section>

        {ledger.loading ? (
          <SkeletonCard rows={3} />
        ) : ledger.data ? (
          <Section title="Overall" subtitle="All-time recorded activity">
            <Card padding="p-5" className="gap-5">
              <View className="gap-1">
                <Text variant="caption">
                  {mixed ? "Net received" : "Money received"}
                </Text>
                <Text className="font-amount tabular-nums text-2xl font-semibold tracking-tight text-foreground">
                  {formatMoney(mixed ? overall.in - overall.out : overall.in)}
                </Text>
              </View>
              <View className="gap-1 border-t border-border pt-3">
                {mixed ? (
                  <>
                    <FactRow label="Money in" value={formatMoney(overall.in)} />
                    <FactRow
                      label="Money out"
                      value={formatMoney(overall.out)}
                    />
                  </>
                ) : null}
                <FactRow
                  label="Rent still owed"
                  value={
                    <Money
                      owed={finance.outstandingAllTime > 0}
                      value={finance.outstandingAllTime}
                    />
                  }
                />
              </View>
              <Text variant="caption">
                {plural(overall.inCount, "payment")}
                {mixed ? ` · ${plural(overall.outCount, "expense")}` : ""}
              </Text>
              <Button
                label="View statement"
                variant="outline"
                onPress={() => router.push("/manage/finance/statement")}
              />
            </Card>
          </Section>
        ) : null}

        {/* --------------------------------------------------- month by month */}
        {ledger.data && byMonth.length > 0 ? (
          <Section
            subtitle="Tap a month to see it in detail below"
            title="Month by month"
          >
            <Card padding="px-5 py-1">
              {(allMonths ? byMonth : byMonth.slice(0, MONTHS_SHOWN)).map(
                (entry, index) => {
                  const reportIndex = report.period.months.indexOf(entry.month);

                  return (
                    <View
                      className={
                        index > 0 ? "border-t border-border" : undefined
                      }
                      key={entry.month}
                    >
                      <MonthRow
                        label={dates.period(entry.month)}
                        mixed={mixed}
                        money={entry}
                        onPress={
                          reportIndex < 0
                            ? undefined
                            : () =>
                                setMonth(reportIndex === 0 ? "" : entry.month)
                        }
                        selected={entry.month === report.period.month}
                      />
                    </View>
                  );
                },
              )}
              {byMonth.length > MONTHS_SHOWN ? (
                <Pressable
                  accessibilityRole="button"
                  className="items-center border-t border-border py-3 active:opacity-70"
                  onPress={() => setAllMonths((current) => !current)}
                >
                  <Text className="text-primary" variant="label">
                    {allMonths
                      ? "Show fewer"
                      : `Show all ${byMonth.length} months`}
                  </Text>
                </Pressable>
              ) : null}
            </Card>
          </Section>
        ) : null}

        <Text className="text-center" variant="caption">
          {`Figures as of ${dates.dateTime(report.generatedAt)}`}
        </Text>
      </View>

      {/* ----------------------------------------------------------- sheets */}
      <Sheet
        bare
        onClose={() => setSheet(null)}
        open={sheet === "month"}
        title="Report month"
      >
        {report.period.months.map((option, index) => {
          const selected = option === report.period.month;

          return (
            <SheetRow
              key={option}
              label={dates.period(option)}
              onPress={() => {
                setSheet(null);
                // The current month is the default key, so picking it again
                // reuses the cached report instead of fetching it twice.
                setMonth(index === 0 ? "" : option);
              }}
              selected={selected}
              subtitle={index === 0 ? "This month so far" : undefined}
              trailing={
                selected ? (
                  <Glyph color={colors.primary} name="checkmark" size={20} />
                ) : undefined
              }
            />
          );
        })}
      </Sheet>

      <DownloadSheet
        busy={downloading}
        // Several hostels come as one month's PDF, so the range and CSV step aside.
        formats={many ? ["pdf"] : undefined}
        onClose={() => setSheet(null)}
        onDownload={({ format, months }) => {
          setSheet(null);
          const to = report.period.month;
          if (many) {
            void downloadBranches("statement", to);
            return;
          }
          const earliest = byMonth.at(-1)?.month ?? addBsMonths(to, -23);
          const range = spanPeriods(months, to, earliest, addBsMonths);
          if (format === "pdf") void downloadStatement(range.from, range.to);
          else void exportStatementCsv(months);
        }}
        open={sheet === "pdf"}
        spans={many ? ["1"] : undefined}
        title="Download statement"
      >
        {hostels.length > 1 ? (
          <View className="gap-2">
            <Text className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hostels</Text>
            <Segmented onChange={setScope} options={SCOPES} value={scope} />
            {scope === "pick"
              ? hostels.map((hostel) => {
                  const on = picked.includes(hostel.id);
                  return (
                    <SheetRow
                      key={hostel.id}
                      label={hostel.name}
                      onPress={() =>
                        setPicked((list) => (on ? list.filter((id) => id !== hostel.id) : [...list, hostel.id]))
                      }
                      selected={on}
                      subtitle={hostel.isBranch ? hostel.branchLabel || "Branch" : "Main hostel"}
                      trailing={on ? <Glyph color={colors.primary} name="checkmark" size={18} /> : null}
                    />
                  );
                })
              : null}
          </View>
        ) : null}
        <View className="gap-2">
          <Text className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Also</Text>
          <SheetRow
            label={`Performance report · ${dates.period(report.period.month)}`}
            onPress={() => {
              setSheet(null);
              if (many) void downloadBranches("report", report.period.month);
              else void downloadPdf();
            }}
            subtitle="Rent, residents and listing for the month"
            trailing={<Glyph color={colors.mutedForeground} name="bar-chart" size={20} />}
          />
        </View>
      </DownloadSheet>

      <Sheet
        bare
        onClose={() => setSheet(null)}
        open={sheet === "exports"}
        title="Report tools"
      >
        {attendance ? (
          <SheetRow
            label="Night check-ins"
            subtitle="Last 30 days"
            onPress={() => setSheet("night")}
          />
        ) : null}
        {foodTiming ? (
          <SheetRow
            label="Meal timing"
            subtitle="Last 30 days"
            onPress={() => setSheet("food")}
          />
        ) : null}
        <View className="gap-3 px-5 pb-2 pt-4">
          <Text variant="label">Download</Text>
          <Segmented onChange={setExportMonths} options={EXPORT_MONTHS} value={exportMonths} />
          <Segmented onChange={setExportFormat} options={EXPORT_FORMATS} value={exportFormat} />
        </View>
        {REPORT_EXPORTS.map((entry) => (
          <SheetRow
            key={entry.report}
            label={entry.label}
            onPress={() => {
              if (!exporting) {
                void exportReport(entry.report);
              }
            }}
            subtitle={`${exportFormat.toUpperCase()} · ${EXPORT_MONTHS.find((range) => range.value === exportMonths)?.label}. No phone numbers or addresses`}
            trailing={
              <Glyph
                color={colors.mutedForeground}
                name="download"
                size={20}
              />
            }
          />
        ))}
      </Sheet>
      <Sheet
        onClose={() => setSheet(null)}
        open={sheet === "night"}
        title="Night check-ins"
      >
        {attendance ? (
          <View className="gap-4 pb-2">
            <Text variant="caption">
              {`Last ${attendance.summary.windowDays} days · ${plural(attendance.summary.pings, "check-in")}`}
            </Text>
            <Meter
              label={`${Math.round(attendance.summary.averageAttendanceRate * 100)}% accounted for`}
              percent={attendance.summary.averageAttendanceRate * 100}
            />
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label={`Inside · ${attendance.summary.zones.inside}`}
                tone="brand"
              />
              <Chip label={`Nearby · ${attendance.summary.zones.nearby}`} />
              <Chip label={`Outside · ${attendance.summary.zones.outside}`} />
            </View>

            {attendance.frequentlyAbsent.length > 0 ? (
              <View className="gap-3 border-t border-border pt-3">
                <Text variant="label">Most often away</Text>
                {attendance.frequentlyAbsent.slice(0, 5).map((resident) => (
                  <View
                    className="flex-row items-center justify-between gap-3"
                    key={resident.residentId}
                  >
                    <View className="flex-1">
                      <Text numberOfLines={1}>{resident.name}</Text>
                      <Text variant="caption">
                        {`Away ${resident.outside} of ${plural(resident.total, "night")}`}
                      </Text>
                    </View>
                    <Badge
                      label={`${Math.round(resident.attendanceRate * 100)}%`}
                      tone={
                        resident.attendanceRate < 0.5 ? "warning" : "neutral"
                      }
                    />
                  </View>
                ))}
              </View>
            ) : null}

            <Text variant="caption">Zones only, never locations.</Text>
          </View>
        ) : null}
      </Sheet>

      <Sheet
        onClose={() => setSheet(null)}
        open={sheet === "food"}
        title="Meal timing"
      >
        {foodTiming ? (
          <View className="gap-4 pb-2">
            <View className="flex-row gap-3">
              <StatTile
                icon="notifications"
                label="Announced"
                value={String(foodTiming.summary.totalAnnouncements)}
              />
              <StatTile
                icon="checkmark-circle"
                label="On time"
                tone="success"
                value={String(foodTiming.summary.onTimeAnnouncements)}
              />
              <StatTile
                icon="time"
                label="Late"
                tone={
                  foodTiming.summary.lateAnnouncements > 0
                    ? "warning"
                    : "neutral"
                }
                value={String(foodTiming.summary.lateAnnouncements)}
              />
            </View>

            {foodTiming.byMeal.map((meal) => (
              <View
                className="flex-row items-center justify-between gap-3"
                key={meal.mealType}
              >
                <View className="flex-1">
                  <Text variant="label">{humanizeEnum(meal.mealType)}</Text>
                  <Text variant="caption">
                    {`Usually ready ${clockTime(meal.averageReadyMinutes)}${meal.scheduledTiming ? ` · scheduled ${meal.scheduledTiming}` : ""}`}
                  </Text>
                </View>
                <Badge
                  label={delayLabel(meal.averageDelayMinutes)}
                  tone={
                    meal.averageDelayMinutes === null
                      ? "neutral"
                      : meal.averageDelayMinutes > 10
                        ? "warning"
                        : "success"
                  }
                />
              </View>
            ))}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
