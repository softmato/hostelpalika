import { Image } from "expo-image";
import { Pressable, View } from "react-native";

import { openInBranch } from "@/components/hostel-switcher";
import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Glyph } from "@/components/ui/glyph";
import { Meter } from "@/components/ui/meter";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { type AdminBranchRow, getBranchesSummary } from "@/lib/admin-api";
import { API_BASE_URL } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { hostelStatus } from "@/lib/hostel-status";
import { absoluteMediaUrl } from "@/lib/media";

/** All months owed; the month's own shortfall on a server too old to say. */
const owed = (row: AdminBranchRow) => row.totalDue ?? row.due;

/** Share of beds filled, weighted by each hostel's beds. */
function occupancyOf(rows: readonly AdminBranchRow[]) {
  const beds = rows.reduce((total, row) => total + row.beds, 0);
  if (beds === 0) return null;
  const filled = rows.reduce((total, row) => total + (row.beds * (row.occupancyPercent ?? 0)) / 100, 0);
  return Math.round((filled / beds) * 100);
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1 gap-0.5">
      <Text variant="caption">{label}</Text>
      <Text className="text-base font-semibold text-foreground" numberOfLines={1} variant={null}>
        {value}
      </Text>
    </View>
  );
}

function HostelCard({ month, row }: { month: string; row: AdminBranchRow }) {
  const { colors } = useAppTheme();
  const cover = absoluteMediaUrl(row.coverUrl, API_BASE_URL);
  const kind = row.isBranch ? row.branchLabel || "Branch" : "Main hostel";
  const full = row.occupancyPercent;

  return (
    <Pressable
      accessibilityHint="Switches to this hostel"
      accessibilityRole="button"
      className="gap-4 rounded-2xl border border-border bg-card p-4 active:opacity-80"
      onPress={() => openInBranch(row, "/(admin)")}
    >
      <View className="flex-row items-center gap-3">
        {cover ? (
          <Image contentFit="cover" source={{ uri: cover }} style={{ borderRadius: 12, height: 44, width: 44 }} />
        ) : (
          <View className="h-11 w-11 items-center justify-center rounded-xl bg-muted">
            <Glyph color={colors.foreground} name={row.isBranch ? "branch" : "hostel"} size={20} />
          </View>
        )}
        <View className="flex-1">
          <Text className="text-base font-semibold text-foreground" numberOfLines={1} variant={null}>
            {row.name}
          </Text>
          <Text numberOfLines={1} variant="caption">
            {[kind, row.area].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <Badge label={hostelStatus(row.status).label} tone={hostelStatus(row.status).tone} />
        <Glyph color={colors.mutedForeground} name="chevron-forward" size={16} />
      </View>

      <View className="flex-row items-end justify-between gap-3">
        <View className="gap-0.5">
          <Text variant="caption">Still due</Text>
          <Text className="text-2xl font-semibold tracking-tight text-foreground" variant={null}>
            {formatMoney(owed(row))}
          </Text>
        </View>
        <View className="items-end gap-0.5">
          <Text variant="caption">Collected {month}</Text>
          <Text className="text-base font-semibold text-primary" variant={null}>
            {formatMoney(row.collected)}
          </Text>
        </View>
      </View>

      <View className="gap-1.5">
        <Meter height={6} label={null} percent={full} reading="share" />
        <View className="flex-row justify-between">
          <Text variant="caption">
            {row.residents} residents{full === null ? "" : ` · ${full}% full`}
          </Text>
          {row.openComplaints ? (
            <Text className="text-xs font-medium text-warning" variant={null}>
              {row.openComplaints} open complaint{row.openComplaints === 1 ? "" : "s"}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

/**
 * Every hostel at a glance, opened over the hostel you are in (switcher sheet →
 * All branches). Read-only: each branch keeps its own data and is worked in by
 * switching to it, so a tap on a card does exactly that. Full figures for all
 * branches at once come as a download from the main hostel's reports.
 */
export default function AllBranchesScreen() {
  const dates = useDates();
  const summary = useResource(getBranchesSummary, { cacheKey: "account:admin:branches" });
  const header = <AppBar accent centerTitle showBack title="All branches" />;

  if (!summary.data) {
    return (
      <Screen header={header}>
        {summary.error ? (
          <ErrorState message={summary.error} onRetry={summary.reload} />
        ) : (
          <View className="gap-4 pt-1">
            <SkeletonCard rows={3} />
            <SkeletonCard rows={3} />
          </View>
        )}
      </Screen>
    );
  }

  const rows = summary.data.hostels;
  const name = summary.data.period ? dates.periodMonth(summary.data.period) : "";
  const month = name && name !== "—" ? `in ${name}` : "this month";
  const sum = (pick: (row: AdminBranchRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const full = occupancyOf(rows);

  return (
    <Screen header={header} onRefresh={summary.refresh} refreshing={summary.refreshing} scroll>
      <View className="gap-4 pt-1">
        <View className="gap-4 rounded-2xl border border-border bg-card p-4">
          <View>
            <Text className="text-lg font-semibold text-foreground" variant={null}>
              Together
            </Text>
            <Text variant="caption">{rows.length} hostels · all months</Text>
          </View>
          <View className="gap-0.5">
            <Text variant="caption">Still due</Text>
            <Text variant="display">{formatMoney(sum(owed))}</Text>
          </View>
          <View className="flex-row gap-3">
            <Figure label={`Collected ${month}`} value={formatMoney(sum((row) => row.collected))} />
            <Figure label="Residents" value={String(sum((row) => row.residents))} />
          </View>
          {full === null ? null : (
            <View className="gap-1.5">
              <Meter height={6} label={null} percent={full} reading="share" />
              <Text variant="caption">{full}% of beds filled</Text>
            </View>
          )}
        </View>

        <Text className="px-1 pt-1" variant="label">
          Each hostel
        </Text>
        {rows.map((row) => (
          <HostelCard key={row.id} month={month} row={row} />
        ))}

        <Text className="px-1 text-center" variant="caption">
          Download every branch together from the main hostel&apos;s Reports.
        </Text>
      </View>
    </Screen>
  );
}
