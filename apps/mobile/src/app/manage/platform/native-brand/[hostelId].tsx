import { hasNativePart, NATIVE_PAY_DAYS, NATIVE_TEST_DAYS, nativeCanGoLive, nativeDues, nativeHalf, nativePackageLabel, nativeSettingUp, nativeWaitsFor } from "@hostel/plans/native-brand";
import { NATIVE_PHASES, nativeGuide } from "@hostel/plans/native-guide";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { HowList, NativeGuideButton } from "@/components/native-guide";
import { NativeDuesList, NativeNews } from "@/components/native-progress";
import { AskedFor, NativeChangeSection } from "@/components/native-requests";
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
  openNativeToAll,
  raiseNativeBill,
  removeNativeTester,
  sendNativeUpdate,
  setNativeFirst,
  showNativePreview,
  switchNative,
  tickNativeSteps,
} from "@/lib/native-branding-api";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * One Native Branding client: how far it is, its bills, who may see it early, and the
 * switches. Its package, period prices, addresses and app keys are changed on the website.
 */
const CYCLES: [NativeCycle, string][] = [["monthly", "Monthly"], ["halfYearly", "Half-yearly"], ["annual", "Yearly"]];
const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;

export default function NativeClientScreen() {
  const { hostelId } = useLocalSearchParams<{ hostelId: string }>();
  const dates = useDates();
  const load = useCallback(() => getNativeClient(hostelId), [hostelId]);
  const client = useResource(load, { cacheKey: `platform:native-brand:${hostelId}` });
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"first" | "off" | "tester" | "update" | null>(null);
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

  const steps = data.steps ?? [];
  const did = (key: string) => steps.some((step) => step.key === key && step.done);
  const guide = nativeGuide(data.slug);
  const next = steps.find((step) => !step.done)?.key;
  const chosen = steps.find((step) => step.key === stepKey);
  const help = guide.find((step) => step.key === stepKey);
  const paid = did("agreement") && did("setupRest");
  const ready = nativeCanGoLive(steps, !paid);
  const canOpen = paid && did("approved") && nativeCanGoLive(steps, true);
  const settingUp = nativeSettingUp(data.state);
  const state = NATIVE_STATES[data.state];

  function openToAll() {
    openConfirm({
      confirmLabel: "Open to everybody",
      message: "Everybody in the hostel can use their own portal from now on, free of charge. Nothing is billed until you press Go live.",
      onConfirm: () => run("Open to everybody", () => openNativeToAll(hostelId, true)),
      title: `Open ${data!.brand.name || data!.hostel.name} to everybody?`,
    });
  }

  function goLive() {
    openConfirm({
      confirmLabel: "Go live",
      message: paid ? `Everybody has it from now on. Their first period starts and is billed today, and the owner has ${NATIVE_PAY_DAYS} days to pay.` : "No period is paid. One free month starts today, for everybody, without a setup fee or a signed agreement.",
      onConfirm: () => run("Live", () => nativeGoLive(hostelId, paid ? undefined : "monthly")),
      title: `Put ${data!.brand.name || data!.hostel.name} live?`,
    });
  }

  function toTest() {
    openConfirm({
      confirmLabel: "Ready to test",
      message: `The owner gets a mail, and has ${NATIVE_TEST_DAYS} days to try it and approve it. Only testers see it.`,
      onConfirm: () => run("The owner was told", () => showNativePreview(hostelId, true)),
      title: "Tell the owner it is ready?",
    });
  }

  return (
    <Screen header={header} onRefresh={client.refresh} refreshing={client.refreshing} scroll>
      <View className="gap-6">
        <View>
          <FactRow label="Now" value={<Badge className="self-end" label={state.label} tone={state.tone} />} />
          <FactRow label="Package" value={nativePackageLabel(data.parts)} />
          <FactRow label="Address" value={data.host ?? "Not set yet"} />
          {settingUp ? <FactRow label="Setup paid" value={`${rupees(data.setupPaid ?? 0)} of ${rupees(data.setupFee ?? 0)}`} /> : null}
          {data.state === "PREVIEW" ? <FactRow label="Testing" value={data.approved ? "Approved" : data.problem ? "Stopped by a problem" : data.testOver ? "Over, waits for the rest" : `Until ${dates.date(data.testEnds)}`} /> : null}
          {data.payBy ? <FactRow label="First period, pay by" value={dates.date(data.payBy)} /> : null}
          {data.end ? <FactRow label="Runs until" value={dates.date(data.end)} /> : null}
          {data.offAt ? <FactRow label="Switched off" value={data.offReason} /> : null}
          {hasNativePart(data.parts, "android") ? (
            <FactRow
              label="App"
              value={data.release?.number ? `Release ${data.release.number}${data.release.needsBuild ? ", needs a new build" : data.release.behind ? `, ${data.release.behind} behind` : ""}` : "Not out yet"}
            />
          ) : null}
        </View>

        {data.problem ? (
          <Section title="The owner found a problem">
            <Text>{data.problem.text}</Text>
            <Text className="pt-1" variant="caption">{`${dates.date(data.problem.at)}. Press Ready to test again when it is fixed.`}</Text>
          </Section>
        ) : null}

        <NativeChangeSection brand={data} onChanged={(now) => client.setData(() => now)} />

        {NATIVE_PHASES.map(({ keys, title }) => ({ mine: steps.filter((step) => keys.includes(step.key)), title })).filter(({ mine }) => mine.length).map(({ mine, title }) => (
        <Section key={title} title={`${title} · ${mine.every((step) => step.done) ? "done" : `${mine.filter((step) => step.done).length} of ${mine.length}`}`}>
          <Rows>
            {mine.map((step) => (
              <TintRow
                icon={step.done ? "checkmark-circle" : "time"}
                key={step.key}
                onPress={() => {
                  setStepKey(step.key);
                  setStepOpen(true);
                }}
                title={guide.find((one) => one.key === step.key)?.title ?? step.key}
                tone={step.done ? "success" : step.key === next ? "warning" : "neutral"}
                value={step.key === next ? (guide.find((one) => one.key === step.key)?.who === "Client" ? "Waiting for them" : "Your turn") : undefined}
              />
            ))}
          </Rows>
        </Section>
        ))}

        {data.request && !data.request.waiting ? (
          <Section title="The owner asked for">
            <AskedFor request={data.request} />
          </Section>
        ) : null}

        <Section action={<Button label="Send" onPress={() => setSheet("update")} size="sm" variant="ghost" />} title="Updates to the owner">
          {data.updates?.length ? <NativeNews news={data.updates} /> : <Text variant="muted">None sent yet.</Text>}
        </Section>

        {settingUp || data.payBy ? (
          <Section title="What they pay, and when">
            <NativeDuesList dues={nativeDues({ ...data, cycle: data.cycle ?? "monthly" })} />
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
            {data.payments?.map((payment, at) => (
              <TintRow
                icon="receipt"
                key={`${payment.invoiceNumber} ${at}`}
                subtitle={payment.paidAt ? `Paid ${dates.date(payment.paidAt)}` : payment.invoiceNumber}
                title={payment.kind === "NATIVE_SETUP" ? "Setup" : (CYCLES.find(([key]) => key === payment.cycle)?.[1] ?? "Period")}
                tone="success"
                value={rupees(payment.amount)}
              />
            ))}
          </Rows>
          <View className="flex-row flex-wrap gap-2 pt-2">
            {settingUp && !data.setupPaid && data.price.setup > 0 ? (
              <Button
                disabled={busy}
                label={`First payment: ${rupees(data.setupFirst ?? nativeHalf(data.price.setup))}`}
                onPress={() => {
                  setText(String(data.setupFirst ?? nativeHalf(data.price.setup)));
                  setSheet("first");
                }}
                size="sm"
                variant="outline"
              />
            ) : null}
            {data.price.setup > 0 ? (
              <Button disabled={busy} label="Bill setup" onPress={() => void run("Bill ready", () => raiseNativeBill(hostelId, null))} size="sm" variant="outline" />
            ) : null}
            {(data.end ? CYCLES : []).map(([cycle, label]) => (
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
              {data.state === "SETUP" || data.problem || data.testOver ? (
                <Button disabled={busy || !did("address")} label={data.state === "SETUP" ? "Ready to test" : "Ready to test again"} onPress={toTest} />
              ) : null}
              <Button disabled={busy || !ready} label={paid ? "Go live" : "Go live, one month free"} onPress={goLive} variant={paid && ready ? "primary" : "outline"} />
              {ready ? null : <Text variant="caption">{`Go live waits for ${nativeWaitsFor(steps, !paid).join(" and ")}.`}</Text>}
              {data.state === "PREVIEW" && canOpen ? <Button disabled={busy} label="Open to everybody, free" onPress={openToAll} variant="outline" /> : null}
              {data.state === "OPEN" ? <Button disabled={busy} label="Close it again" onPress={() => void run("Only testers see it now", () => openNativeToAll(hostelId, false))} variant="outline" /> : null}
              {data.state === "PREVIEW" ? <Button disabled={busy} label="Hide from testers" onPress={() => void run("Hidden", () => showNativePreview(hostelId, false))} variant="outline" /> : null}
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
          <Text className="text-lg font-semibold text-foreground">{sheet === "first" ? "The first payment" : sheet === "off" ? "Switch off?" : sheet === "update" ? "Send an update" : "Add a tester"}</Text>
          <Input
            autoCapitalize={sheet === "tester" ? "none" : "sentences"}
            hint={sheet === "first" ? `Half is ${rupees(nativeHalf(data.price.setup))}. They pay the rest after they have tried it.` : undefined}
            keyboardType={sheet === "first" ? "number-pad" : "default"}
            label={sheet === "first" ? "To pay first, NPR" : sheet === "off" ? "Reason" : sheet === "update" ? "How the work goes" : "Email or phone"}
            maxLength={sheet === "off" ? 500 : sheet === "update" ? 1000 : 120}
            multiline={sheet === "update"}
            onChangeText={setText}
            value={text}
          />
          <Button
            disabled={sheet === "first" ? !/^\d+$/.test(text.trim()) || Number(text) > data.price.setup : text.trim().length < 3}
            label={sheet === "first" ? "Save" : sheet === "off" ? "Switch off" : sheet === "update" ? "Send to the owner" : "Add"}
            loading={busy}
            onPress={() =>
              void (sheet === "first"
                ? run("Saved", () => setNativeFirst(hostelId, Number(text) === nativeHalf(data.price.setup) ? null : Number(text)))
                : sheet === "off"
                ? run("Switched off", () => switchNative(hostelId, false, text.trim()))
                : sheet === "update"
                  ? run("Sent to the owner", () => sendNativeUpdate(hostelId, text.trim()))
                  : run("Added", () => addNativeTester(hostelId, text.trim())))
            }
            variant={sheet === "off" ? "danger" : "primary"}
          />
        </View>
      </Sheet>
    </Screen>
  );
}
