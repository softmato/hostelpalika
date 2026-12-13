import { View } from "react-native";

import { BillBreakdown } from "@/components/bill-extras";
import { StatusPill } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { Money } from "@/components/ui/money";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import type { ResidentLedger } from "@/lib/admin-manage-api";
import { billTitle, trailBills } from "@/lib/desk-collect";
import { humanizeEnum } from "@/lib/format";

/**
 * Everything one resident has been billed and has paid, newest first: each bill
 * with its lines (rent, admission fee, deposit, fine, khata) and, under it, every
 * payment taken against it. The collect sheet opens it; the resident's record shows it.
 */
export function PaymentTrail({ ledger }: { ledger: ResidentLedger }) {
  const { colors } = useAppTheme();
  const dates = useDates();
  const bills = trailBills(ledger);

  return (
    <View className="gap-4">
      <View className="flex-row rounded-2xl bg-muted px-4 py-3">
        <View className="flex-1">
          <Text variant="caption">Paid so far</Text>
          <Money value={ledger.totals.paid} />
        </View>
        <View className="flex-1">
          <Text variant="caption">Still owed</Text>
          <Money owed={ledger.totals.outstanding > 0} value={ledger.totals.outstanding} />
        </View>
      </View>

      {bills.length === 0 ? <Text variant="muted">Nothing billed yet.</Text> : null}

      {bills.map((bill) => (
        <View className="gap-1.5" key={bill.invoiceId}>
          <View className="flex-row items-center justify-between gap-2 px-1">
            <Text className="flex-1" variant="label">
              {/* "Aswin rent", not a bare month: a late payment under it carries a later month's date. */}
              {billTitle(bill, dates.period)}
              {bill.period ? " rent" : ""}
            </Text>
            <StatusPill status={bill.status} />
          </View>
          <Card padding="px-4 py-3">
            <BillBreakdown dueAmount={bill.dueAmount} lines={bill.lines} paidAmount={bill.paidAmount} total />
            {bill.payments.map((payment, index) => (
              <View
                className="mt-2 flex-row items-center gap-3 border-t border-border pt-2"
                key={`${payment.occurredAt}-${index}`}
              >
                <Glyph color={colors.success} name="checkmark-circle" size={18} />
                <View className="flex-1">
                  <Text variant="label">{`Paid on ${dates.date(payment.occurredAt)}`}</Text>
                  <Text variant="caption">
                    {[humanizeEnum(payment.method), payment.receiptNumber].filter(Boolean).join(" · ")}
                  </Text>
                </View>
                <Money value={payment.amount} />
              </View>
            ))}
          </Card>
        </View>
      ))}
    </View>
  );
}
