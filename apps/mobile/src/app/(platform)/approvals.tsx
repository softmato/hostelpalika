import { router } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";

import { AdminSearchBar } from "@/components/admin-search-bar";
import { Quiet, Rows, type Tint, TintRow } from "@/components/platform-ui";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useResource } from "@/hooks/use-resource";
import {
  getPlatformHostelList,
  type HostelListPage,
  type HostelStage,
  type PlatformHostel,
  statusLabel,
} from "@/lib/platform-admin-api";

/**
 * Hostels — the web's Hostel Approvals in one list, read on the server: the tab
 * is the server's `stage`, search and city narrow there too, and the counts are
 * the response's `counts` (which ignore search and city, so the tabs stay put).
 * Archived is a separate read, as on the web. A row opens the hostel, where
 * every action the web offers for its stage lives.
 */

const FILTERS: readonly { key: "all" | "archived" | HostelStage; label: string }[] = [
  { key: "pending", label: "Review" },
  { key: "owner", label: "Not submitted" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All" },
  { key: "archived", label: "Archived" },
];

type FilterKey = (typeof FILTERS)[number]["key"];

const STATUS_TINT: Record<string, Tint> = { APPROVED: "brand", PENDING_APPROVAL: "warning", PUBLISHED: "success", REJECTED: "danger", SUSPENDED: "danger" };

function HostelRow({ hostel }: { hostel: PlatformHostel }) {
  const suspended = Boolean(hostel.suspension);
  const kycIn = hostel.kyc?.status === "SUBMITTED" && hostel.status !== "PUBLISHED" && hostel.status !== "APPROVED";

  return (
    <TintRow
      icon="hostel"
      onPress={() => router.push(`/manage/platform/hostel/${hostel.id}`)}
      subtitle={[hostel.location.area, hostel.location.city, hostel.owner?.name].filter(Boolean).join(" · ") || undefined}
      title={hostel.name}
      tone={suspended ? "danger" : kycIn ? "warning" : (STATUS_TINT[hostel.status] ?? "neutral")}
      value={kycIn ? "KYC in" : suspended ? (hostel.suspension!.stage === "SUSPENDED" ? "Suspended" : "Notice") : hostel.status === "PUBLISHED" ? "Live" : statusLabel(hostel.status)}
    />
  );
}

export default function PlatformHostelsScreen() {
  const [filter, setFilter] = useState<FilterKey>("pending");
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const needle = useDebouncedValue(search.trim(), 300);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = useMemo(
    () => ({
      archived: filter === "archived",
      city: city || undefined,
      search: needle || undefined,
      stage: filter === "all" || filter === "archived" ? undefined : filter,
    }),
    [city, filter, needle],
  );
  const load = useCallback(() => getPlatformHostelList(query), [query]);
  const list = useResource<HostelListPage>(load, { cacheKey: `platform:hostels:${filter}|${city}|${needle}` });

  // Counts come from the live read; the archived read carries archived counts.
  const [liveCounts, setLiveCounts] = useState<HostelListPage["counts"] | null>(null);
  const [cities, setCities] = useState<string[]>([]);
  if (list.data && filter !== "archived" && (list.data.counts ?? null) !== liveCounts) setLiveCounts(list.data.counts ?? null);
  if (list.data && !city && !needle && (list.data.cities ?? []).join() !== cities.join()) setCities(list.data.cities ?? []);

  const pagination = list.data?.pagination;
  const rows = list.data?.hostels ?? [];

  const loadMore = async () => {
    if (!pagination?.hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await getPlatformHostelList({ ...query, page: pagination.page + 1 });
      list.setData((current) => (current ? { ...next, hostels: [...current.hostels, ...next.hostels] } : next));
    } catch {
      // The button stays; the rows already shown are untouched.
    } finally {
      setLoadingMore(false);
    }
  };

  const countOf = (key: FilterKey) => (key === "archived" || !liveCounts ? undefined : liveCounts[key]);

  return (
    <Screen
      header={<AdminSearchBar onQueryChange={setSearch} placeholder="Name, area or city" query={search} title="Hostels" />}
      insideTabs
      onRefresh={list.refresh}
      refreshing={list.refreshing}
      scroll
    >
      <View className="gap-4">
        <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
          {FILTERS.map((entry) => {
            const count = countOf(entry.key);
            return (
              <Chip
                key={entry.key}
                label={count !== undefined ? `${entry.label} · ${count}` : entry.label}
                onPress={() => setFilter(entry.key)}
                tone={filter === entry.key ? "brand" : "neutral"}
              />
            );
          })}
        </ScrollView>

        {cities.length > 1 ? (
          <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
            {["", ...cities].map((name) => (
              <Chip key={name || "any"} label={name || "Any city"} onPress={() => setCity(name)} tone={city === name ? "brand" : "neutral"} />
            ))}
          </ScrollView>
        ) : null}

        {list.loading ? (
          <SkeletonRows rows={6} />
        ) : list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : rows.length === 0 ? (
          <Quiet tone={needle || city || filter !== "pending" ? "neutral" : "success"}>
            {needle || city ? "No match. Try another name, area or city." : filter === "pending" ? "No hostel is waiting on a decision." : "No hostel in this list."}
          </Quiet>
        ) : (
          <Rows>
            {rows.map((hostel) => (
              <HostelRow hostel={hostel} key={hostel.id} />
            ))}
          </Rows>
        )}

        {pagination?.hasMore && !list.loading ? (
          <Button label={loadingMore ? "Loading…" : `Show more · ${rows.length} of ${pagination.total}`} loading={loadingMore} onPress={() => void loadMore()} variant="outline" />
        ) : null}
      </View>
    </Screen>
  );
}
