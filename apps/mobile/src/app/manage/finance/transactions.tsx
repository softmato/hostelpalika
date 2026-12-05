import { useMemo, useState } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Grid, StatTile } from "@/components/ui/layout";
import { CardRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import type { AdminLedger, AdminLedgerEntry } from "@/lib/admin-api";
import { adminQuery } from "@/lib/admin-queries";
import { formatMoney } from "@/lib/format";

/**
 * Transactions — the web's Finance → Transactions on the phone: every bill this
 * hostel ever raised, what came in against it, what is still owed. Same read as
 * the Statement (`admin:ledger`), a different question: the Statement is money
 * in and out of the bank, this is bill by bill.
 */

type Settlement = "SETTLED" | "PARTIAL" | "OUTSTANDING";
type Tab = "ALL" | Settlement;

// Same rule as the web's `settlementOf` in hostel-admin-transactions-page.tsx.
function settlementOf(entry: AdminLedgerEntry): Settlement {
  if (entry.paidAmount >= entry.dueAmount && entry.dueAmount > 0) return "SETTLED";
  if (entry.paidAmount > 0) return "PARTIAL";
  return "OUTSTANDING";
}

const BADGE = {
  OUTSTANDING: { label: "Owed", tone: "danger" },
  PARTIAL: { label: "Partial", tone: "warning" },
  SETTLED: { label: "Paid", tone: "success" },
} as const;

const methodText = (method?: string) =>
  method ? method.charAt(0) + method.slice(1).toLowerCase().replace(/_/g, " ") : "";

export default function TransactionsScreen() {
  const dates = useDates();
  const query = adminQuery.ledger();
  const ledger = useResource<AdminLedger>(query.load, { cacheKey: query.key, topics: query.topics });
  const [tab, setTab] = useState<Tab>("ALL");
  const [search, setSearch] = useState("");
  const header = <AppBar accent centerTitle showBack subtitle="Every bill and what came in" title="Transactions" />;

  const entries = useMemo(
    () => (ledger.data?.entries ?? []).map((entry) => ({ ...entry, settlement: settlementOf(entry) })),
    [ledger.data],
  );

  const totals = useMemo(
    () => ({
      collected: entries.reduce((sum, entry) => sum + entry.paidAmount, 0),
      outstanding: entries.reduce((sum, entry) => sum + Math.max(entry.dueAmount - entry.paidAmount, 0), 0),
    }),
    [entries],
  );

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const byPeriod = new Map<string, typeof entries>();

    for (const entry of entries) {
      if (tab !== "ALL" && entry.settlement !== tab) continue;
      const heading = entry.month ? dates.period(entry.month) : "One-off";
      if (term && !`${entry.residentName} ${heading} ${entry.remarks ?? ""}`.toLowerCase().includes(term)) continue;
      byPeriod.set(heading, [...(byPeriod.get(heading) ?? []), entry]);
    }

    return [...byPeriod];
  }, [dates, entries, search, tab]);

  if (ledger.loading) {
    return (
      <Screen header={header}>
        <SkeletonRows rows={6} />
      </Screen>
    );
  }

  if (ledger.error || !ledger.data) {
    return (
      <Screen header={header}>
        <ErrorState message={ledger.error ?? "Transactions could not be loaded."} onRetry={ledger.reload} />
      </Screen>
    );
  }

  const count = (key: Settlement) => entries.filter((entry) => entry.settlement === key).length;
  const opening = ledger.data.openingBalance;

  return (
    <Screen header={header} onRefresh={ledger.refresh} refreshing={ledger.refreshing} scroll>
      <View className="gap-5 pt-1">
        <Grid maxColumns={3}>
          {[
            ...(opening
              ? [
                  <StatTile
                    icon="wallet"
                    key="opening"
                    label="Opening balance"
                    trend={dates.date(opening.asOf)}
                    value={formatMoney(opening.amount)}
                  />,
                ]
              : []),
            <StatTile
              icon="receipt"
              key="collected"
              label="Collected"
              tone="success"
              trend="Received to date"
              value={formatMoney(totals.collected)}
            />,
            <StatTile
              icon="alarm"
              key="outstanding"
              label="Outstanding"
              tone="danger"
              trend="Still owed"
              value={formatMoney(totals.outstanding)}
            />,
          ]}
        </Grid>

        <View className="gap-3">
          <Segmented
            onChange={setTab}
            options={[
              { count: entries.length, label: "All", value: "ALL" },
              { count: count("SETTLED"), label: "Paid", value: "SETTLED" },
              { count: count("PARTIAL"), label: "Partial", value: "PARTIAL" },
              { count: count("OUTSTANDING"), label: "Owed", value: "OUTSTANDING" },
            ]}
            value={tab}
          />
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setSearch}
            placeholder="Search resident or month"
            returnKeyType="search"
            value={search}
          />
        </View>

        {groups.length === 0 ? (
          <Card>
            <EmptyState compact description="Bills show here once they are raised." title="No transactions" />
          </Card>
        ) : (
          groups.map(([heading, list]) => (
            <View className="gap-2" key={heading}>
              <SectionHeader title={heading} />
              {list.map((entry) => (
                <CardRow
                  key={entry.id}
                  right={<Badge label={BADGE[entry.settlement].label} tone={BADGE[entry.settlement].tone} />}
                  subtitle={[
                    `${formatMoney(entry.paidAmount)} of ${formatMoney(entry.dueAmount)}`,
                    methodText(entry.paymentMethod ?? entry.method),
                    entry.paidDate ? dates.date(entry.paidDate) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  title={entry.residentName || "Unnamed resident"}
                />
              ))}
            </View>
          ))
        )}

        {ledger.data.truncated ? (
          <EmptyState compact description="Only the newest 5000 bills are shown." title="Older bills left out" />
        ) : null}
      </View>
    </Screen>
  );
}
