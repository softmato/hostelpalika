import { PAYMENT_WAYS, takesOnlineOnly } from "@hostel/constants/payment-ways";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { BankNameField } from "@/components/manage/bank-name-field";
import { useKycDraft } from "@/components/manage/kyc-draft";
import { ExtraAccountRows, ExtraAccountSheet, usePaymentSetup } from "@/components/manage/payment-setup";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { WalletMark } from "@/components/ui/wallet-mark";
import { useAppTheme } from "@/hooks/use-app-theme";
import { updatePaymentProfile, type PaymentProfile } from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { toastError } from "@/lib/toast";

type PaymentField = "bankName" | "bankAccountName" | "bankAccountNumber" | "esewaId" | "khaltiId" | "qrPayeeName" | "qrPayeeNumber";
const GROUPS: { key: "bank" | "esewa" | "khalti"; title: string; mark: string; fields: [PaymentField, string][] }[] = [
  { key: "bank", title: "Bank", mark: "BANK", fields: [["bankName", "Bank"], ["bankAccountName", "Name on the account"], ["bankAccountNumber", "Account number"]] },
  { key: "esewa", title: "eSewa", mark: "ESEWA", fields: [["esewaId", "eSewa ID"]] },
  { key: "khalti", title: "Khalti", mark: "KHALTI", fields: [["khaltiId", "Khalti ID"]] },
];
const mask = (value?: string | null) => value ? `•••• ${value.slice(-4)}` : "Not added";

/** Two ways to be paid: online checkout has its own screen; manual opens here. Rent fields are one draft the wizard saves; the QR and extra accounts save on their own. */
export function KycPayments({ onSaved }: { onSaved: () => Promise<void> | void }) {
  const setup = usePaymentSetup({ onSaved: () => void onSaved() });
  const { colors } = useAppTheme();
  const [draft, setDraft] = useState<Partial<Record<PaymentField, string>>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [account, setAccount] = useState<number | "new" | null>(null);
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState<boolean | null>(null);
  const profile = setup.profile;
  const value = (field: PaymentField) => draft[field] ?? profile?.[field] ?? "";
  const changes = Object.fromEntries(Object.entries(draft).filter(([field, text]) => text !== (profile?.[field as keyof PaymentProfile] ?? "")));
  const dirty = Object.keys(changes).length > 0;
  const save = async () => {
    setSaving(true);
    try {
      const next = await updatePaymentProfile(changes);
      setup.resource.setData(() => next);
      setDraft({});
      await onSaved();
      return true;
    } catch (error) { toastError("Not saved", readApiError(error)); return false; }
    finally { setSaving(false); }
  };
  useKycDraft({ dirty, busy: saving || Boolean(setup.qrBusy) || setup.saving, save });
  if (setup.resource.loading) return <SkeletonCard rows={3} />;
  if (setup.resource.error || !profile) return <ErrorState message={setup.resource.error ?? "Could not load payments."} onRetry={setup.resource.reload} />;
  const set = (key: PaymentField) => (text: string) => setDraft(previous => ({ ...previous, [key]: text }));
  const field = ([key, label]: [PaymentField, string]) => key === "bankName"
    ? <BankNameField key={key} onChange={set(key)} value={value(key)} />
    : <Input key={key} leading={<Glyph color={colors.mutedForeground} name={/Name/.test(key) ? "person" : /Number|Id/.test(key) ? "card" : "business"} size={18} />} label={label} value={value(key)} onChangeText={set(key)} keyboardType={/Number|Id/.test(key) ? "numbers-and-punctuation" : "default"} />;
  const summary = (group: (typeof GROUPS)[number]) => group.key === "bank"
    ? value("bankAccountNumber") ? `${value("bankName") || "Bank"} · ${mask(value("bankAccountNumber"))}` : "Not added"
    : mask(value(group.fields[0][0]));
  const online = takesOnlineOnly(profile.enabledProviders);
  const added = Boolean(profile.staticQrAssetId || profile.bankAccountNumber || profile.esewaId || profile.khaltiId || profile.extraAccounts?.length);
  const manual = opened ?? added;
  return <View className="gap-4">
    {(["online", "manual"] as const).map((way) => <Card className="gap-3" key={way}>
      <View className="flex-row items-start gap-3">
        <Glyph color={colors.primary} name={way === "online" ? "flash" : "qr-code"} size={22} />
        <View className="flex-1 gap-0.5"><Text variant="subtitle">{PAYMENT_WAYS[way].name}</Text><Text variant="muted">{PAYMENT_WAYS[way].text}</Text></View>
        {way === "online" ? online ? <Badge label="On" tone="success" /> : null : added ? <Badge label="Added" tone="success" /> : null}
      </View>
      {way === "online"
        ? <Button label={online ? "Open" : PAYMENT_WAYS.online.action} onPress={() => router.push("/manage/finance/gateway/FONEPAY")} variant={online ? "outline" : "primary"} />
        : <Button label={manual ? "Hide" : PAYMENT_WAYS.manual.action} onPress={() => setOpened(!manual)} variant="outline" />}
    </Card>)}
    {manual ? <>
    <Card className="items-center gap-3">
      {setup.qrSource ? <Image cachePolicy="memory-disk" source={setup.qrSource} contentFit="contain" style={{ width: 176, height: 176 }} /> : <Glyph name="qr-code" color={colors.mutedForeground} size={72} />}
      {profile.qrPayeeName ? <Text variant="subtitle">{profile.qrPayeeName}</Text> : null}
      {profile.qrPayeeNumber ? <Text variant="muted">{mask(profile.qrPayeeNumber)}</Text> : null}
      <View className="w-full flex-row gap-2"><Button className="flex-1" label={setup.qrBusy ? "Uploading…" : setup.qrSource ? "Change QR" : "Add QR"} disabled={Boolean(setup.qrBusy)} variant="outline" onPress={() => void setup.pickQr()} />{setup.qrSource ? <Button className="flex-1" label="Edit name" variant="outline" onPress={() => setEditing(editing === "qr" ? null : "qr")} /> : null}</View>
      {setup.qrSource ? <Button className="w-full" disabled={Boolean(setup.qrBusy)} label={setup.qrBusy === "remove" ? "Removing…" : "Remove QR"} variant="ghost" onPress={() => openConfirm({ confirmLabel: "Remove", destructive: true, message: "Residents will stop seeing this QR.", title: "Remove the QR?", onConfirm: setup.removeQr })} /> : null}
      {editing === "qr" ? <View className="w-full gap-3"><Text variant="muted">Change only if wrong.</Text>{field(["qrPayeeName", "Name on QR"])}{field(["qrPayeeNumber", "Number on QR"])}</View> : null}
    </Card>
    <Card padding="p-0" className="overflow-hidden">
      {GROUPS.map((group, at) => {
        const added = Boolean(value(group.fields[group.fields.length - 1][0]));
        return <View key={group.key} className={at ? "border-t border-border" : ""}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: editing === group.key }} onPress={() => setEditing(editing === group.key ? null : group.key)} className="min-h-20 flex-row items-center gap-3 p-4 active:opacity-70">
            <WalletMark name={group.key === "bank" ? value("bankName") || "BANK" : group.mark} size={44} square />
            <View className="flex-1 gap-1"><Text variant="subtitle">{group.key === "bank" && value("bankName") ? value("bankName") : group.title}</Text><Text variant="muted">{summary(group)}</Text></View>
            <Glyph name={editing === group.key ? "chevron-up" : added ? "checkmark" : "add"} size={22} color={colors.primary} />
          </Pressable>
          {editing === group.key ? <View className="gap-3 px-4 pb-4">{group.fields.map(field)}</View> : null}
        </View>;
      })}
      <View className="px-4"><ExtraAccountRows accounts={profile.extraAccounts ?? []} onOpen={setAccount} /></View>
    </Card>
    <View className="flex-row items-center gap-2"><Glyph name="shield-checkmark" size={20} color={profile.payeeVerifiable ? colors.primary : colors.warning} /><Text variant="muted">{profile.payeeVerifiable ? "We can check receipts" : "Receipts need a check"}</Text></View>
    </> : null}
    {dirty ? <Text variant="muted" className="text-warning">Not saved</Text> : null}
    <ExtraAccountSheet editing={account} onClose={() => setAccount(null)} setup={setup} />
  </View>;
}
