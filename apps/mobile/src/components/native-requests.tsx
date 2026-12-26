import {
  DEFAULT_NATIVE_PRICE,
  NATIVE_ADDRESS_NAMES,
  NATIVE_APP_PREFIX,
  NATIVE_CYCLE_NAMES,
  type NativeAsked,
  nativeChanges,
  nativeDues,
  nativeHalf,
  nativePackageLabel,
  nativePackageNames,
  nativePackagePrice,
  nativeShortName,
} from "@hostel/plans/native-brand";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";

import { NativeDuesList } from "@/components/native-progress";
import { Rows, Section, TintRow } from "@/components/platform-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useSiteConfig } from "@/hooks/use-site-config";
import { readApiError } from "@/lib/api-contract";
import { type NativeClient, type NativeTyped, priceNativeChange, startNativeClient } from "@/lib/native-branding-api";
import { setFeedbackStatus } from "@/lib/platform-admin-api";
import { toastError, toastSuccess } from "@/lib/toast";

const openClient = (hostelId: string) => router.push({ params: { hostelId }, pathname: "/manage/platform/native-brand/[hostelId]" });

/** What an owner sent: on the request, and beside the steps while we set the client up. */
export function AskedFor({ request: { contact, package: { address, appId, color, cycle, host, logoUrl, message, name, parts } } }: { request: Pick<NativeAsked, "contact" | "package"> }) {
  return (
    <>
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl" style={{ backgroundColor: color }}>
          {logoUrl ? <Image contentFit="contain" source={{ uri: logoUrl }} style={{ height: 48, width: 48 }} /> : null}
        </View>
        <View className="min-w-0 flex-1">
          <Text className="font-semibold text-foreground" numberOfLines={1}>{name}</Text>
          <Text variant="caption">{color}</Text>
        </View>
      </View>
      <View>
        <FactRow label="Package" value={nativePackageNames(parts).join(", ")} />
        <FactRow label="Pay for" value={NATIVE_CYCLE_NAMES[cycle]} />
        <FactRow label="Address" value={host ?? NATIVE_ADDRESS_NAMES[address].replace(/^./, (first) => first.toUpperCase())} />
        {appId ? <FactRow label="App ID" value={`${NATIVE_APP_PREFIX}${appId}`} /> : null}
        <FactRow label="Sent by" value={contact.name} />
      </View>
      {message ? <Text>{message}</Text> : null}
      {contact.phone ? <Button label={`Call ${contact.phone}`} onPress={() => void Linking.openURL(`tel:${contact.phone}`)} variant="outline" /> : null}
    </>
  );
}

const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;
const whole = (text: string) => Number(text.replace(/[^0-9]/g, "")) || 0;

/**
 * What we ask, typed by superadmin. A new client signs and pays the first part; one we built
 * for already (`brand`) says yes or no to the price of its change. The website's `ApproveDialog`.
 */
export function PriceForm({ asked, brand, onDone }: { asked: Pick<NativeAsked, "hostel" | "package">; brand?: NativeClient; onDone: (now: NativeClient) => void }) {
  const { config } = useSiteConfig();
  const { hostel, package: { address, appId, cycle: wants, name, parts } } = asked;
  const list = nativePackagePrice({ ...DEFAULT_NATIVE_PRICE, ...config.plans.native }, parts, address);
  const sent = brand?.change && !brand.request?.waiting ? brand.change : null;
  const cycle = brand?.cycle ?? wants;
  const [slug, setSlug] = useState(appId ?? nativeShortName(name));
  const [once, setOnce] = useState(brand ? (sent?.once ?? brand.quote?.once ?? 0) : list.setup);
  const [first, setFirst] = useState<number | null>(null);
  const [period, setPeriod] = useState((brand ? (sent ?? brand.quote)?.price : list)?.[cycle] ?? list[cycle]);
  const [busy, setBusy] = useState(false);
  const now = Math.min(first ?? nativeHalf(once), once);

  async function submit() {
    const typed: NativeTyped = { once, price: { [cycle]: period } };
    setBusy(true);
    try {
      const row = brand ? await priceNativeChange(hostel.id, typed) : await startNativeClient(hostel.id, slug, parts, typed, first === null ? undefined : now);
      toastSuccess(brand ? "Price sent. They say yes or no." : "Approved. The owner gets a mail.");
      onDone(row);
    } catch (error) {
      toastError("Could not do that", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {brand ? null : (
        <Input
          autoCapitalize="none"
          hint={`${NATIVE_APP_PREFIX}${slug || "…"} is the app's ID on Google Play. It can never change.`}
          label="App ID"
          maxLength={31}
          onChangeText={(text) => setSlug(text.toLowerCase().replace(/[^a-z0-9]/g, ""))}
          value={slug}
        />
      )}
      <Input keyboardType="number-pad" label={brand ? "To pay once for this change, NPR" : "Setup, paid once, NPR"} onChangeText={(text) => setOnce(whole(text))} value={String(once)} />
      {brand || !once ? null : (
        <Input
          hint={first === null ? "Half. Put in less if they cannot pay that much now." : `The rest is ${rupees(once - now)}.`}
          keyboardType="number-pad"
          label="To pay first, NPR"
          onChangeText={(text) => setFirst(whole(text))}
          value={String(first ?? nativeHalf(once))}
        />
      )}
      <Input keyboardType="number-pad" label={`Then for ${NATIVE_CYCLE_NAMES[cycle]}, NPR`} onChangeText={(text) => setPeriod(whole(text))} value={String(period)} />
      {brand ? null : <NativeDuesList dues={nativeDues({ cycle, price: { ...list, [cycle]: period, setup: once }, setupFirst: now }, true)} />}
      <Text variant="caption">
        {brand
          ? `They get a mail with this price, and say yes or no.${once ? " The work starts when they have paid." : ""}`
          : `They get a mail to sign the agreement${now ? ` and pay ${rupees(now)}` : ""}. The work starts that day.`}
      </Text>
      <Button disabled={busy || period < 1 || (!brand && slug.length < 3)} label={brand ? "Send the price" : "Approve and send"} loading={busy} onPress={() => void submit()} />
    </>
  );
}

/** A change a client asked for since: our price, their answer, and what we wait for. */
export function NativeChangeSection({ brand, onChanged }: { brand: NativeClient; onChanged: (now: NativeClient) => void }) {
  const dates = useDates();
  const [open, setOpen] = useState(false);
  const { change } = brand;
  const waiting = brand.request?.waiting ? brand.request : null;
  if (!waiting && !change) return null;
  const asked = waiting?.package ?? change!.package;

  return (
    <Section title="A change to their package">
      <Text>
        {waiting
          ? "They want a change. Look at it, and send them your price."
          : change!.agreed
            ? `They said yes. The work starts when they have paid ${rupees(change!.once)}.`
            : `You sent the price on ${dates.date(change!.at)}: ${rupees(change!.once)} once. They have not answered yet.`}
      </Text>
      {nativeChanges({ host: brand.host, look: brand.brand, parts: brand.parts }, asked).map((one) => (
        <Text key={one} variant="caption">{one}</Text>
      ))}
      {change?.agreed && !waiting ? null : (
        <Button className="mt-3" label={waiting ? "Look and send a price" : "Send another price"} onPress={() => setOpen(true)} variant={waiting ? "primary" : "outline"} />
      )}
      <Sheet onClose={() => setOpen(false)} open={open} title="Your price">
        <View className="gap-4 pb-2">
          <AskedFor request={{ contact: brand.request?.contact ?? { name: "", phone: "" }, package: asked }} />
          <PriceForm
            asked={{ hostel: brand.hostel, package: asked }}
            brand={brand}
            onDone={(now) => {
              setOpen(false);
              onChanged(now);
            }}
          />
        </View>
      </Sheet>
    </Section>
  );
}

/**
 * The packages owners built and sent from their portal on the website, for superadmin: who to
 * call, what they want, and our price for it. `started`: hostels that have Native Branding already.
 */
export function NativeRequests({ onChanged, rows, started }: { onChanged: () => void; rows: NativeAsked[]; started: string[] }) {
  const dates = useDates();
  const [row, setRow] = useState<NativeAsked | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function close(id: string) {
    setBusy(true);
    try {
      await setFeedbackStatus(id, "DONE");
      setOpen(false);
      toastSuccess("Request closed");
      onChanged();
    } catch (error) {
      toastError("Could not do that", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  if (!rows.length) return null;

  return (
    <Section count={rows.length} title="Requests">
      <Rows>
        {rows.map((one) => (
          <TintRow
            icon="mail"
            key={one.id}
            onPress={() => {
              setRow(one);
              setOpen(true);
            }}
            subtitle={`${nativePackageLabel(one.package.parts)} · ${dates.date(one.sentAt)}`}
            title={one.hostel.name}
            tone="warning"
          />
        ))}
      </Rows>
      <Sheet onClose={() => setOpen(false)} open={open} title={row?.hostel.name}>
        {row ? (
          <View className="gap-4 pb-2">
            <AskedFor request={row} />
            {started.includes(row.hostel.id) ? (
              <Button
                label="Look at the change"
                onPress={() => {
                  setOpen(false);
                  openClient(row.hostel.id);
                }}
              />
            ) : (
              <PriceForm
                asked={row}
                key={row.id}
                onDone={() => {
                  setOpen(false);
                  onChanged();
                  openClient(row.hostel.id);
                }}
              />
            )}
            <Button disabled={busy} label="Close request" loading={busy} onPress={() => void close(row.id)} variant="ghost" />
          </View>
        ) : null}
      </Sheet>
    </Section>
  );
}
