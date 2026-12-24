import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { EmptyCard } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { readApiError } from "@/lib/api-contract";
import { CLIENT } from "@/lib/client-brand";
import { formatMoney } from "@/lib/format";
import { type ReceiptVerification, verifyReceipt } from "@/lib/public-api";
import { toastError } from "@/lib/toast";

/** Is this receipt real? Type the code printed on it — the web's `/verify-receipt`. No account needed. */
export default function VerifyReceiptScreen() {
  const dates = useDates();
  const { code: linked } = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(linked ?? "");
  const [result, setResult] = useState<ReceiptVerification | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async (value: string) => {
    setBusy(true);
    try {
      setResult(await verifyReceipt(value.trim()));
    } catch (error) {
      toastError("Could not check it", readApiError(error));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!linked) return;
    // A tick later, not inside the effect: checking sets state.
    const timer = setTimeout(() => void check(linked), 0);
    return () => clearTimeout(timer);
  }, [check, linked]);

  return (
    <Screen header={<AppBar showBack title="Check a receipt" />} scroll>
      <View className="gap-4 pt-1">
        <Input
          autoCapitalize="characters"
          autoCorrect={false}
          label="Code on the receipt"
          onChangeText={setCode}
          onSubmitEditing={() => void check(code)}
          placeholder="HP-XXXX-XXXX-XXXX"
          returnKeyType="search"
          value={code}
        />
        <Button disabled={code.trim().length < 4} label="Check" loading={busy} onPress={() => void check(code)} />

        {result && !result.found ? (
          <EmptyCard
            description={`Look for typos. If the code is right, ${CLIENT ? "this receipt was not made here" : "HostelPalika did not make this receipt"}.`}
            title="No receipt has this code"
          />
        ) : null}

        {result?.found ? (
          <Card>
            <View className="flex-row pb-1">
              <Badge
                label={result.voidedAt ? "This receipt was cancelled" : "Real certified receipt"}
                tone={result.voidedAt ? "danger" : "success"}
              />
            </View>
            <FactRow label="Amount" value={formatMoney(result.amount)} />
            <FactRow label="Resident" value={result.residentName} />
            <FactRow label="Paid to" value={result.hostelName} />
            {result.period ? <FactRow label="For" value={result.period} /> : null}
            <FactRow label="Issued" value={dates.date(result.issuedAt)} />
            <FactRow label="Receipt number" value={result.receiptNumber} />
            {result.voidedAt ? <FactRow label="Cancelled" value={dates.date(result.voidedAt)} /> : null}
            <Text className="pt-2" variant="caption">
              If the amount or name on the paper is different, the paper is not real.
            </Text>
          </Card>
        ) : null}
      </View>
    </Screen>
  );
}
