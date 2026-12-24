import { useState } from "react";
import { View } from "react-native";

import { Figures, Quiet, Rows, Section, type Tint, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import { getHostelPayments } from "@/lib/platform-owner-api";

/** What residents of every hostel are billed and have paid (web `/platform/payments`). Read only: a hostel keeps its own bills. */

const STATUS: Record<string, { label: string; tone: Tint }> = {
  OVERDUE: { label: "Overdue", tone: "danger" },
  PAID: { label: "Paid", tone: "success" },
  PARTIAL: { label: "Part paid", tone: "warning" },
  UNPAID: { label: "Unpaid", tone: "warning" },
};

export default function HostelPaymentsScreen() {
  const dates = useDates();
  const payments = useResource(getHostelPayments, { cacheKey: "platform:hostel-payments" });
  const [show, setShow] = useState<"ALL" | "OVERDUE" | "PAID" | "UNPAID">("ALL");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const rows = (payments.data?.recent ?? []).filter(
    (row) =>
      (show === "ALL" || row.status === show || (show === "UNPAID" && row.status === "PARTIAL")) &&
      `${row.hostelName} ${row.month}`.toLowerCase().includes(needle),
  );
  const overview = payments.data?.overview;

  return (
    <Screen header={<AppBar showBack title="Hostel payments" />} onRefresh={payments.refresh} refreshing={payments.refreshing} scroll>
      {payments.loading ? (
        <SkeletonRows rows={8} />
      ) : payments.error || !overview ? (
        <ErrorState message={payments.error ?? "Could not load payments."} onRetry={payments.reload} />
      ) : (
        <View className="gap-6 pt-2">
          <Figures
            items={[
              { label: "Billed", value: formatMoney(overview.totalDue) },
              { label: "Paid", tone: "brand", value: formatMoney(overview.totalPaid) },
              { label: "Still owed", tone: overview.outstanding ? "warning" : undefined, value: formatMoney(overview.outstanding) },
            ]}
          />
          {payments.data?.proofs.length ? (
            <Section count={overview.pendingProofs} title="Receipts waiting on a hostel">
              <Rows>
                {payments.data.proofs.map((proof) => (
                  <TintRow
                    icon="receipt"
                    key={proof.id}
                    subtitle={[proof.month, proof.transactionCode, proof.submittedAt ? dates.date(proof.submittedAt) : null].filter(Boolean).join(" · ")}
                    title={proof.hostelName}
                    tone="warning"
                    value={formatMoney(proof.amount)}
                  />
                ))}
              </Rows>
            </Section>
          ) : null}
          <Section count={rows.length} title="Bills">
            <Segmented
              onChange={setShow}
              options={[
                { label: "All", value: "ALL" },
                { label: "Unpaid", value: "UNPAID" },
                { label: "Overdue", value: "OVERDUE" },
                { label: "Paid", value: "PAID" },
              ]}
              value={show}
            />
            <Input autoCorrect={false} onChangeText={setQuery} placeholder="Hostel or month" value={query} />
            {rows.length === 0 ? (
              <Quiet tone="neutral">No bill matches.</Quiet>
            ) : (
              <Rows>
                {rows.map((row) => (
                  <TintRow
                    icon="receipt"
                    key={row.id}
                    subtitle={[row.month, STATUS[row.status]?.label ?? row.status, row.dueDate ? `due ${dates.date(row.dueDate)}` : null].filter(Boolean).join(" · ")}
                    title={row.hostelName}
                    tone={STATUS[row.status]?.tone ?? "neutral"}
                    value={formatMoney(row.dueAmount)}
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
