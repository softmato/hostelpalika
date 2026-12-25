import { hasNativePart, nativeCanGoLive, nativePackageLabel } from "@hostel/plans/native-brand";
import { nativeGuide } from "@hostel/plans/native-guide";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { HowList, NativeGuideButton } from "@/components/native-guide";
import { AskedFor } from "@/components/native-requests";
import { Rows, Section, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import {
  addNativeTester,
  getNativeClient,
  NATIVE_STATES,
  type NativeClient,
  type NativeCycle,
  nativeGoLive,
  raiseNativeBill,
  removeNativeTester,
  showNativePreview,
  switchNative,
  tickNativeSteps,
} from "@/lib/native-branding-api";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * One Native Branding client: how far it is, its bills, who may see it early, and the
 * switches. A new client, its package, prices, addresses and app keys are typed on the website.
 */
const CYCLES: [NativeCycle, string][] = [["monthly", "Monthly"], ["halfYearly", "Half-yearly"], ["annual", "Yearly"]];
const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;

export default function NativeClientScreen() {
  const { hostelId } = useLocalSearchParams<{ hostelId: string }>();
  const dates = useDates();
  const load = useCallback(() => getNativeClient(hostelId), [hostelId]);
  const client = useResource(load, { cacheKey: `platform:native-brand:${hostelId}` });
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"off" | "tester" | null>(null);
  const [stepKey, setStepKey] = useState("");
  const [stepOpen, setStepOpen] = useState(false);
  const [text, setText] = useState("");
  const data = client.data;

  async function run(done: string, change: () => Promise<NativeClient | unknown>) {
    setBusy(true);
    try {
      const now = await change();
      if (now && typeof now === "object" && "steps" in now) client.setData(() => now as NativeClient);
      else client.refresh();
      toastSuccess(done);
      setSheet(null);
      setText("");
    } catch (error) {
      toastError("That did not work", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <AppBar actions={data ? <NativeGuideButton parts={data.parts} slug={data.slug} /> : undefined} showBack title={data?.brand.name || data?.hostel.name || "Native Branding"} />
  );

  if (!data) {
    return (
      <Screen header={header}>{client.error ? <ErrorState message={client.error} onRetry={client.reload} /> : <SkeletonRows rows={6} />}</Screen>
    );
  }

  // `more`: the first period was paid, and costs this much more now. Going live then says so.
  const steps: (NonNullable<NativeClient["steps"]>[number] & { more?: number })[] = data.steps ?? [];
  const guide = nativeGuide(data.slug);
  const next = steps.find((step) => !step.done)?.key;
  const chosen = steps.find((step) => step.key === stepKey);
  const help = guide.find((step) => step.key === stepKey);
  const paid = steps.some((step) => step.key === "period" && (step.done || step.more));
  const ready = nativeCanGoLive(steps);
  const settingUp = data.state === "SETUP" || data.state === "PREVIEW";
  const state = NATIVE_STATES[data.state];

  function goLive() {
    openConfirm({
      confirmLabel: "Go live",
      message: paid ? "The paid period starts today, for everybody." : "No period is paid. One free month starts today, for everybody, without a setup fee or a signed agreement.",
      onConfirm: () => run("Live", () => nativeGoLive(hostelId, paid ? undefined : "monthly")),
      title: `Put ${data!.brand.name || data!.hostel.name} live?`,
    });
  }

  return (
    <Screen header={header} onRefresh={client.refresh} refreshing={client.refreshing} scroll>
      <View className="gap-6">
        <View>
          <FactRow label="Now" value={<Badge className="self-end" label={state.label} tone={state.tone} />} />
          <FactRow label="Package" value={nativePackageLabel(data.parts)} />
          <FactRow label="Address" value={data.host ?? "Not set yet"} />
          {data.end ? <FactRow label="Runs until" value={dates.date(data.end)} /> : null}
          {data.offAt ? <FactRow label="Switched off" value={data.offReason} /> : null}
          {hasNativePart(data.parts, "android") ? (
            <FactRow
              label="App"
              value={data.release?.number ? `Release ${data.release.number}${data.release.needsBuild ? ", needs a new build" : data.release.behind ? `, ${data.release.behind} behind` : ""}` : "Not out yet"}
            />
          ) : null}
        </View>

        <Section title={`Steps · ${steps.filter((step) => step.done).length} of ${steps.length}`}>
          <Rows>
            {steps.map((step) => (
              <TintRow
                icon={step.done ? "checkmark-circle" : "time"}
                key={step.key}
                onPress={() => {
                  setStepKey(step.key);
                  setStepOpen(true);
                }}
                subtitle={step.done ? undefined : guide.find((one) => one.key === step.key)?.who}
                title={guide.find((one) => one.key === step.key)?.title ?? step.key}
                tone={step.done ? "success" : step.key === next ? "warning" : "neutral"}
                value={step.more ? `${rupees(step.more)} more` : step.key === next ? "Next" : undefined}
              />
            ))}
          </Rows>
        </Section>

        {data.request ? (
          <Section title="The owner asked for">
            <AskedFor request={data.request} />
          </Section>
        ) : null}

        <Section title="Bills">
          <Rows>
            {data.bills?.map((bill) => (
              <TintRow
                icon="receipt"
                key={bill.invoiceNumber}
                subtitle={bill.invoiceNumber}
                title={bill.kind === "NATIVE_SETUP" ? "Setup" : (CYCLES.find(([key]) => key === bill.cycle)?.[1] ?? "Period")}
                tone="warning"
                value={bill.inReview ? "Being checked" : rupees(bill.amountDue)}
              />
            ))}
          </Rows>
          <View className="flex-row flex-wrap gap-2 pt-2">
            {data.price.setup > 0 ? (
              <Button disabled={busy} label="Bill setup" onPress={() => void run("Bill ready", () => raiseNativeBill(hostelId, null))} size="sm" variant="outline" />
            ) : null}
            {CYCLES.map(([cycle, label]) => (
              <Button disabled={busy} key={cycle} label={`Bill ${label.toLowerCase()}`} onPress={() => void run("Bill ready", () => raiseNativeBill(hostelId, cycle))} size="sm" variant="outline" />
            ))}
          </View>
        </Section>

        <Section action={<Button label="Add" onPress={() => setSheet("tester")} size="sm" variant="ghost" />} title="Testers">
          <Rows>
            {data.testers?.length ? (
              data.testers.map((tester) => (
                <TintRow
                  icon="person"
                  key={tester.id}
                  right={<Button disabled={busy} label="Remove" onPress={() => void run("Removed", () => removeNativeTester(hostelId, tester.id))} size="sm" variant="ghost" />}
                  subtitle={tester.email ?? undefined}
                  title={tester.name}
                />
              ))
            ) : (
              <Text className="py-2" variant="muted">
                Nobody yet.
              </Text>
            )}
          </Rows>
        </Section>

        <View className="gap-2">
          {settingUp ? (
            <>
              <Button disabled={busy || !ready} label={paid ? "Go live" : "Go live, one month free"} onPress={goLive} />
              {ready ? null : <Text variant="caption">{steps.some((step) => step.key === "mail") ? "The address and the mail must work first." : "The address must work first."}</Text>}
              <Button
                disabled={busy}
                label={data.state === "SETUP" ? "Show to testers" : "Hide from testers"}
                onPress={() => void run("Saved", () => showNativePreview(hostelId, data.state === "SETUP"))}
                variant="outline"
              />
            </>
          ) : null}
          {data.offAt ? (
            <Button disabled={busy} label="Switch on" onPress={() => void run("Switched on", () => switchNative(hostelId, true))} variant="outline" />
          ) : (
            <Button disabled={busy} label="Switch off" onPress={() => setSheet("off")} variant="danger" />
          )}
        </View>
      </View>

      <Sheet onClose={() => setStepOpen(false)} open={stepOpen} title={help?.title}>
        {help && chosen ? (
          <View className="gap-5 pb-2">
            <Text variant="caption">{`${help.who} · ${help.when}`}</Text>
            <HowList how={help.how} />
            {chosen.hand ? (
              <Button
                disabled={busy}
                label={chosen.done ? "Undo" : "Mark done"}
                loading={busy}
                onPress={() =>
                  void run("Saved", () => tickNativeSteps(hostelId, steps.filter((s) => s.hand && s.done !== (s.key === chosen.key)).map((s) => s.key))).then(() => setStepOpen(false))
                }
                variant={chosen.done ? "outline" : "primary"}
              />
            ) : help.tab ? (
              <Text variant="caption">Do this step in superadmin on the website.</Text>
            ) : null}
          </View>
        ) : null}
      </Sheet>
      <Sheet fitContent onClose={() => setSheet(null)} open={sheet !== null}>
        <View className="gap-4 pb-2 pt-4">
          <Text className="text-lg font-semibold text-foreground">{sheet === "off" ? "Switch off?" : "Add a tester"}</Text>
          <Input
            autoCapitalize={sheet === "off" ? "sentences" : "none"}
            label={sheet === "off" ? "Reason" : "Email or phone"}
            maxLength={sheet === "off" ? 500 : 120}
            onChangeText={setText}
            value={text}
          />
          <Button
            disabled={text.trim().length < 3}
            label={sheet === "off" ? "Switch off" : "Add"}
            loading={busy}
            onPress={() =>
              void (sheet === "off"
                ? run("Switched off", () => switchNative(hostelId, false, text.trim()))
                : run("Added", () => addNativeTester(hostelId, text.trim())))
            }
            variant={sheet === "off" ? "danger" : "primary"}
          />
        </View>
      </Sheet>
    </Screen>
  );
}
