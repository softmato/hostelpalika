import {
  NATIVE_ADDRESS_NAMES,
  NATIVE_APP_PREFIX,
  NATIVE_CYCLE_NAMES,
  type NativeAsked,
  nativePackageLabel,
  nativePackageNames,
  nativeShortName,
} from "@hostel/plans/native-brand";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";

import { Rows, Section, TintRow } from "@/components/platform-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { readApiError } from "@/lib/api-contract";
import { startNativeClient } from "@/lib/native-branding-api";
import { setFeedbackStatus } from "@/lib/platform-admin-api";
import { toastError, toastSuccess } from "@/lib/toast";

const openClient = (hostelId: string) => router.push({ params: { hostelId }, pathname: "/manage/platform/native-brand/[hostelId]" });

/** What an owner sent: on the request, and beside the steps while we set the client up. */
export function AskedFor({ request: { contact, package: { address, appId, cycle, host, message, name, parts } } }: { request: NativeAsked }) {
  return (
    <>
      <View>
        <FactRow label="Name to show" value={name} />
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

/**
 * The packages owners built and sent from their portal on the website, for superadmin: who to
 * call, what they want, and Accept. `started`: hostels that have Native Branding already.
 */
export function NativeRequests({ onChanged, rows, started }: { onChanged: () => void; rows: NativeAsked[]; started: string[] }) {
  const dates = useDates();
  const [row, setRow] = useState<NativeAsked | null>(null);
  const [open, setOpen] = useState(false);
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState<"close" | "start" | null>(null);

  async function run(kind: "close" | "start", said: string, work: () => Promise<unknown>) {
    setBusy(kind);
    try {
      await work();
      setOpen(false);
      toastSuccess(said);
      onChanged();
      return true;
    } catch (error) {
      toastError("Could not do that", readApiError(error));
      return false;
    } finally {
      setBusy(null);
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
              setSlug(one.package.appId ?? nativeShortName(one.package.name));
              setOpen(true);
            }}
            subtitle={`${nativePackageLabel(one.package.parts)} · ${dates.date(one.sentAt)}`}
            title={one.hostel.name}
            tone="warning"
          />
        ))}
      </Rows>
      <Sheet fitContent onClose={() => setOpen(false)} open={open} title={row?.hostel.name}>
        {row ? (
          <View className="gap-4 pb-2">
            <AskedFor request={row} />
            {started.includes(row.hostel.id) ? (
              <Button
                label="Open"
                onPress={() => {
                  setOpen(false);
                  openClient(row.hostel.id);
                }}
              />
            ) : (
              <>
                <Input
                  autoCapitalize="none"
                  hint={`${NATIVE_APP_PREFIX}${slug || "…"} is the app's ID on Google Play. It can never change.`}
                  label="App ID"
                  maxLength={31}
                  onChangeText={(text) => setSlug(text.toLowerCase().replace(/[^a-z0-9]/g, ""))}
                  value={slug}
                />
                <Button
                  disabled={slug.length < 3 || busy !== null}
                  label="Accept"
                  loading={busy === "start"}
                  onPress={() =>
                    void run("start", "Accepted. The owner gets a mail.", () => startNativeClient(row.hostel.id, slug, row.package.parts)).then((ok) => {
                      if (ok) openClient(row.hostel.id);
                    })
                  }
                />
              </>
            )}
            <Button disabled={busy !== null} label="Close request" loading={busy === "close"} onPress={() => void run("close", "Request closed", () => setFeedbackStatus(row.id, "DONE"))} variant="ghost" />
          </View>
        ) : null}
      </Sheet>
    </Section>
  );
}
