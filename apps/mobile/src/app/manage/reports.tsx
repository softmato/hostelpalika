import { Glyph } from "@/components/ui/glyph";
import type { AdminLedger } from "@/lib/admin-api";
import {
  monthlyTotals,
  splitTotals,
  statementCredits,
} from "@/lib/hostel-statement";
import { ListingArt } from "@/components/listing-art";
import { router } from "expo-router";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Chip, FactRow, StatTile } from "@/components/ui/layout";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Meter } from "@/components/ui/meter";
import { Money } from "@/components/ui/money";
import { Screen } from "@/components/ui/screen";
import { Sheet, SheetRow } from "@/components/ui/sheet";

import {
  Skeleton,
  SkeletonCard,
  SkeletonTiles,
} from "@/components/ui/skeleton";
import { EmptyCard, ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import type { MonthCompare, PerformanceReport } from "@/lib/admin-manage-api";
import { type AdminReportsData, adminQuery } from "@/lib/admin-queries";
import { ReportDownloads } from "@/components/manage/report-downloads";
import { formatMoney, humanizeEnum } from "@/lib/format";

/** How far the month card rides up onto the painted bar. */
const STRADDLE = 26;

const LIFT = {
  elevation: 8,
  shadowColor: "#000000",
  shadowOffset: { height: 6, width: 0 },
  shadowOpacity: 0.13,
  shadowRadius: 16,
} as const;

type SheetName = "download" | "month" | "food" | "night" | null;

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
function plural(value: number, noun: string, many = `${noun}s`) {
  return `${value.toLocaleString("en-IN")} ${value === 1 ? noun : many}`;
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
 * The month this report is about, and the one way to every file: Download
 * opens the list in `ReportDownloads`, this month's report first.
 */
function MonthCard({
  caption,
  label,
  onDownload,
  onPick,
}: {
  caption: string;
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
          label="Download"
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
              <Text
                className={`text-xs tabular-nums ${selected ? "font-semibold text-foreground" : "text-muted-foreground"}`}
                variant={null}
              >
                {percent(point.collectionRate)}
              </Text>
              <View className="h-24 flex-row items-end gap-1">
                <View
                  className="w-2.5 rounded-t bg-muted-foreground/40"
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
                className={`text-xs ${selected ? "font-semibold text-foreground" : "text-muted-foreground"}`}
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
          <View className="h-2.5 w-2.5 rounded-sm bg-muted-foreground/40" />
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
        <View className="items-end">
          <Money tone={net < 0 ? "debit" : "default"} value={Math.abs(net)} />
          <Text variant="caption">{net < 0 ? "Short" : "Left"}</Text>
        </View>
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

  const header = (
    <View className="bg-background">
      <AppBar accent centerTitle showBack straddle={STRADDLE} title="Reports" />
      <MonthCard
        caption={report?.period.isCurrent ? "This month so far" : "Whole month"}
        label={report ? dates.period(report.period.month) : null}
        onDownload={() => setSheet("download")}
        onPick={() => setSheet("month")}
      />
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
  // A new hostel: one card that says so, not a page of zeros.
  const nothingYet =
    residents.now.total === 0 &&
    ledgerRows.length === 0 &&
    finance.trend.every((point) => point.billed === 0 && point.collected === 0);

  return (
    <Screen
      header={header}
      // Another month starts at its top, not where the last one was left.
      key={report.period.month}
      onRefresh={() => {
        reports.refresh();
        ledger.refresh();
      }}
      refreshing={reports.refreshing}
      scroll
    >
      <View className="gap-6 pt-5">
        {nothingYet ? (
          <EmptyCard
            action={
              <Button
                label="Add residents"
                onPress={() => router.push("/(admin)/residents")}
                size="sm"
              />
            }
            description="Add residents and send the first bill."
            icon="bar-chart"
            title="No figures yet"
          />
        ) : (
          <>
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
                    ? `Check ${plural(finance.pendingProofs, "payment")}`
                    : finance.outstanding > 0
                      ? "See who owes"
                      : "Open Money"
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
          title="Residents"
        >
          <View className="gap-3">
            <View className="flex-row gap-3">
              <StatTile
                icon="log-in"
                label="Checked in"
                tone={residents.movedIn > 0 ? "success" : "neutral"}
                trend={`in ${monthName}`}
                value={String(residents.movedIn)}
              />
              <StatTile
                icon="log-out"
                label="Checked out"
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

        {/* --------------------------------------------------- month by month */}
        {ledger.data && byMonth.length > 0 ? (
          <Section
            subtitle="Tap a month to open it"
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

        {ledger.loading ? (
          <SkeletonCard rows={3} />
        ) : ledger.data ? (
          <Section title="All time">
            <Card padding="p-5" className="gap-5">
              <View className="gap-1">
                <Text variant="caption">
                  {mixed ? "Left after expenses" : "Money received"}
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

          </>
        )}

        {/* --------------------------------------------------------- listing */}
        <Section title="Public listing">
          <Card padding="px-5 py-2">
            <Pressable
              accessibilityLabel={`${plural(listing.inquiries.current, "inquiry", "inquiries")}, ${listing.inquiriesConverted} checked in`}
              accessibilityRole="button"
              className="flex-row items-center gap-4 py-3 active:opacity-70"
              onPress={() => router.push("/manage/inquiries")}
            >
              <ListingArt />
              <View className="flex-1 gap-1">
                <Text variant="subtitle">
                  {plural(listing.inquiries.current, "inquiry", "inquiries")}
                </Text>
                <Text variant="caption">{`${listing.inquiriesConverted} checked in`}</Text>
              </View>
              <Glyph
                name="chevron-forward"
                size={18}
                color={colors.mutedForeground}
              />
            </Pressable>
            {(
              [
                ["Seen in search", listing.appearances],
                ["Page views", listing.views],
                ["Visitors", listing.visitors],
              ] as const
            ).map(([label, figure]) => (
              <View
                className="flex-row items-center justify-between gap-4 border-t border-border py-3"
                key={label}
              >
                <View className="flex-1">
                  <Text variant="label">{label}</Text>
                  <Text variant="caption">
                    {changeLine(figure, previousName)}
                  </Text>
                </View>
                <Text className="text-lg font-semibold tabular-nums text-foreground">
                  {figure.current.toLocaleString("en-IN")}
                </Text>
              </View>
            ))}
            <View className="border-t border-border py-1">
              <FactRow
                label="Rating"
                value={
                  listing.rating.average === null
                    ? "No reviews yet"
                    : `★ ${listing.rating.average.toFixed(1)} · ${plural(listing.rating.total, "review")}`
                }
              />
            </View>
          </Card>
        </Section>

        {/* ------------------------------------------------------------ more */}
        {attendance || foodTiming ? (
          <Section subtitle="Last 30 days" title="Nights and meals">
            <Card padding="px-5 py-1">
              {attendance ? (
                <ListRow
                  icon="moon"
                  onPress={() => setSheet("night")}
                  title="Night status"
                  value={percent(attendance.summary.averageAttendanceRate * 100)}
                />
              ) : null}
              {attendance && foodTiming ? <RowDivider inset /> : null}
              {foodTiming ? (
                <ListRow
                  icon="restaurant"
                  onPress={() => setSheet("food")}
                  title="Meal timing"
                  value={
                    foodTiming.summary.lateAnnouncements > 0
                      ? `${foodTiming.summary.lateAnnouncements} late`
                      : undefined
                  }
                />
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

      <ReportDownloads
        earliest={byMonth.at(-1)?.month ?? report.period.months.at(-1) ?? report.period.month}
        onClose={() => setSheet(null)}
        open={sheet === "download"}
        period={report.period.month}
      />

      <Sheet
        onClose={() => setSheet(null)}
        open={sheet === "night"}
        title="Night status"
      >
        {attendance ? (
          <View className="gap-4 pb-2">
            <Text variant="caption">
              {`Last ${attendance.summary.windowDays} days · ${plural(attendance.summary.pings, "answer")}`}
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
