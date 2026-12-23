import { View } from "react-native";

import { Figures, Quiet, Rows, Section, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import { getAgentWallet } from "@/lib/team-desk-api";

/** An agent's salary: today's, what is in the wallet, and every credit and payout behind it. */
export default function TeamWalletScreen() {
  const dates = useDates();
  const money = useResource(getAgentWallet, { cacheKey: "team:wallet" });
  const wallet = money.data?.wallet;

  return (
    <Screen header={<AppBar accent large title="Wallet" />} insideTabs onRefresh={money.refresh} refreshing={money.refreshing} scroll>
      {money.loading ? (
        <SkeletonRows rows={6} />
      ) : money.error || !wallet ? (
        <ErrorState message={money.error ?? "Could not load."} onRetry={money.reload} />
      ) : (
        <View className="gap-6 pt-5">
          <Figures
            items={[
              { label: "To be paid", tone: "brand", value: formatMoney(wallet.balance) },
              { label: "Today", value: formatMoney(wallet.today.commission) },
              { label: "Paid to you", value: formatMoney(wallet.paidOut) },
            ]}
          />
          <Section title="Today">
            <FactRow label="Hostels added" value={String(wallet.today.hostels)} />
            <FactRow label="Paid" value={formatMoney(wallet.today.paid)} />
            <FactRow label="Due" value={formatMoney(wallet.today.due)} />
            <FactRow label="Your share" value={`${wallet.ratePercent}% of setup fees`} />
            {wallet.pending > 0 ? <FactRow label="More once hostels pay" value={formatMoney(wallet.pending)} /> : null}
          </Section>
          <Section title="History">
            {!money.data?.entries.length ? (
              <Quiet tone="neutral">Nothing earned yet.</Quiet>
            ) : (
              <Rows>
                {money.data.entries.map((entry) => (
                  <TintRow
                    icon={entry.type === "COMMISSION" ? "arrow-down" : "arrow-up"}
                    key={entry.id}
                    subtitle={dates.date(entry.at)}
                    title={entry.type === "COMMISSION" ? entry.hostelName || "Commission" : `Paid to you${entry.method ? ` · ${entry.method}` : ""}`}
                    tone={entry.type === "COMMISSION" ? "success" : "neutral"}
                    value={`${entry.type === "COMMISSION" ? "+" : "−"}${formatMoney(entry.amount)}`}
                  />
                ))}
              </Rows>
            )}
          </Section>
        </View>
      )}
    </Screen>
  );
}
