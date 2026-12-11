import { router } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";

import { Quiet, Rows, type Tint, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Input } from "@/components/ui/input";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import {
  getPlatformHostelList,
  type HostelListPage,
  type HostelPlanTab,
  listHostelPlans,
} from "@/lib/platform-admin-api";
import { type PlanStanding, planStanding } from "@/lib/plan-standing";

/**
 * Hostel plans — the web's Hostels → Subscriptions: every approved hostel's plan
 * as it stands, read on the server (`billable=true&plan=`), with the tab counts
 * from the response's `plans`. Attention first, because those are the ones to
 * chase. A row opens the hostel, where Recharge plan and Suspend live.
 */

const TABS: readonly { key: "all" | HostelPlanTab; label: string }[] = [
  { key: "attention", label: "Needs attention" },
  { key: "active", label: "Paid" },
  { key: "free", label: "Free / trial" },
  { key: "none", label: "No plan" },
  { key: "suspended", label: "Suspended" },
  { key: "all", label: "All" },
];

const STANDING: Record<PlanStanding, { label: string; tone: Tint }> = {
  ACTIVE: { label: "Paid", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
  DUE: { label: "Due", tone: "warning" },
  EXPIRED: { label: "Expired", tone: "danger" },
  FREE: { label: "Free", tone: "brand" },
  LIFETIME: { label: "Lifetime", tone: "success" },
  NONE: { label: "No plan", tone: "neutral" },
  TRIAL: { label: "Trial", tone: "brand" },
  UNPAID: { label: "Unpaid", tone: "danger" },
};

export default function PlatformHostelPlansScreen() {
  const dates = useDates();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("attention");
  const [search, setSearch] = useState("");
  const needle = useDebouncedValue(search.trim(), 300);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = useMemo(() => ({ billable: true, plan: tab === "all" ? undefined : tab, search: needle || undefined }), [needle, tab]);
  const load = useCallback(() => getPlatformHostelList(query), [query]);
  const list = useResource<HostelListPage>(load, { cacheKey: `platform:hostel-plans:${tab}|${needle}` });
  const plans = useResource(listHostelPlans, { cacheKey: "platform:subscriptions:hostels" });

  const [now] = useState(Date.now);
  const planBy = useMemo(() => new Map((plans.data ?? []).map((plan) => [plan.hostelId, plan])), [plans.data]);
  const counts = list.data?.plans ?? null;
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

  return (
    <Screen
      header={<AppBar showBack title="Hostel plans" />}
      onRefresh={() => {
        list.refresh();
        plans.refresh();
      }}
      refreshing={list.refreshing || plans.refreshing}
      scroll
    >
      <View className="gap-4">
        <Input onChangeText={setSearch} placeholder="Hostel name, area or plan" value={search} />

        <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
          {TABS.map((entry) => {
            const count = entry.key === "all" ? undefined : counts?.[entry.key];
            return (
              <Chip
                key={entry.key}
                label={count !== undefined ? `${entry.label} · ${count}` : entry.label}
                onPress={() => setTab(entry.key)}
                tone={tab === entry.key ? "brand" : "neutral"}
              />
            );
          })}
        </ScrollView>

        {list.loading ? (
          <SkeletonRows rows={6} />
        ) : list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : rows.length === 0 ? (
          <Quiet tone={tab === "attention" && !needle ? "success" : "neutral"}>
            {needle ? "No match." : tab === "attention" ? "No plan needs chasing." : "No hostel in this list."}
          </Quiet>
        ) : (
          <Rows>
            {rows.map((hostel) => {
              const plan = planBy.get(hostel.id);
              const standing = STANDING[planStanding(plan, now)];
              const runsOut = plan?.lifetime ? null : (plan?.currentPeriodEnd ?? plan?.freeUntil ?? plan?.trialEndsAt ?? null);
              return (
                <TintRow
                  icon="receipt"
                  key={hostel.id}
                  onPress={() => router.push(`/manage/platform/hostel/${hostel.id}`)}
                  subtitle={
                    [
                      plan?.planName,
                      plan?.owed ? `owes ${formatMoney(plan.owed)}` : null,
                      runsOut ? `${new Date(runsOut).getTime() > now ? "till" : "ended"} ${dates.date(runsOut)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || hostel.location.area
                  }
                  title={hostel.name}
                  tone={standing.tone}
                  value={standing.label}
                />
              );
            })}
          </Rows>
        )}

        {pagination?.hasMore && !list.loading ? (
          <Button label={loadingMore ? "Loading…" : `Show more · ${rows.length} of ${pagination.total}`} loading={loadingMore} onPress={() => void loadMore()} variant="outline" />
        ) : null}
      </View>
    </Screen>
  );
}
