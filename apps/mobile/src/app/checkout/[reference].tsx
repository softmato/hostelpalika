import { FONEPAY_SAME_PHONE } from "@hostel/shared/utils/fonepay-setup";
import { Image } from "expo-image";
import * as Sharing from "expo-sharing";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, View } from "react-native";
import { captureRef } from "react-native-view-shot";

import { AppBar } from "@/components/ui/app-bar";
import { Glyph } from "@/components/ui/glyph";
import { FactRow } from "@/components/ui/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { Qr } from "@/components/ui/qr";
import { Screen } from "@/components/ui/screen";
import { Sheet, SheetRow } from "@/components/ui/sheet";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { WalletMark } from "@/components/ui/wallet-mark";
import { APP_NAME } from "@/constants/branding";
import { useAppTheme } from "@/hooks/use-app-theme";
import { readApiError } from "@/lib/api-contract";
import { openBankApp } from "@/lib/bank-apps";
import { isCheckoutFinished } from "@/lib/checkout";
import { downloadToDevice } from "@/lib/documents";
import { type CheckoutStatus, getCheckoutStatus, receiptPdfUrl } from "@/lib/finance-api";
import { humanizeEnum } from "@/lib/format";
import { saveSilently } from "@/lib/native-downloads";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Where the resident lands after a gateway handoff.
 *
 * ## The browser closing is not evidence
 *
 * The intent's return URL is built server-side as a **web** page —
 * `{siteUrl}/resident/payments/checkout/{reference}` — with no mobile scheme in
 * it, so the in-app browser never redirects to `hostelpalika://` and there is
 * nothing to deep-link off. That is fine, because the browser closing was never
 * proof of anything: a resident can dismiss it mid-payment, or complete one and
 * lose signal before the redirect. So this screen asks the *server*, which asks
 * the *provider*, which is the only authority there is.
 *
 * ## Polling that stops
 *
 * Every second is too fast — the server calls the provider on each poll — and
 * never stopping drains a phone left on this screen. So it backs off, and it
 * halts on `settled`, on a terminal status, or once the intent expires
 * (`lib/checkout.ts`). A resident who genuinely paid but whose intent expired
 * still has the manual route: the claim form.
 *
 * ## A QR attempt (Fonepay) is paid on this screen
 *
 * There is no browser hand-off: the server stored Fonepay's QR on the attempt
 * and returns it while it can still be paid. The resident scans it with another
 * phone, saves it and scans it from their bank app's gallery, or opens a bank
 * app straight onto it. Polling holds at 3 s while the QR shows (the server
 * spaces its own calls to Fonepay), and runs at once when the resident comes
 * back to the app, which is when a payment has most likely just happened.
 */

const FIRST_DELAY_MS = 2000;
const MAX_DELAY_MS = 15_000;
const QR_DELAY_MS = 3000;

export default function CheckoutStatusScreen() {
  const { reference } = useLocalSearchParams<{ reference: string }>();
  const { colors } = useAppTheme();

  const [status, setStatus] = useState<CheckoutStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  /** Bumped by the retry button to restart the loop from the first delay. */
  const [attempt, setAttempt] = useState(0);
  const [banksOpen, setBanksOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bankQuery, setBankQuery] = useState("");
  const [checking, setChecking] = useState(false);
  const qrRef = useRef<View>(null);

  /*
   * The whole loop lives inside the effect.
   *
   * A `useCallback` that schedules itself is a reference to a variable that
   * does not exist yet at the moment it is captured, so each tick re-enters
   * whichever version React had first — a stale closure that survives every
   * later render. Local `let`s are also what makes the cleanup exact: the
   * cancel flag and the pending timer belong to *this* run of the effect, not
   * to the component.
   */
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = FIRST_DELAY_MS;
    let inFlight = false;
    let finished = false;
    let showingQr = false;

    async function tick() {
      if (inFlight || finished) {
        return;
      }

      inFlight = true;

      try {
        const next = await getCheckoutStatus(reference);

        if (cancelled) {
          return;
        }

        setStatus(next);
        setError(null);
        showingQr = next.qr !== null;

        if (isCheckoutFinished(next)) {
          finished = true;
          setDone(true);
          return;
        }
      } catch (caught) {
        if (cancelled) {
          return;
        }

        // A failed poll is not a failed payment — an unreachable server says
        // nothing about whether the provider took the money. Keep polling, and
        // keep whatever status is already on screen.
        setError(readApiError(caught));
      } finally {
        inFlight = false;
      }

      if (cancelled) {
        return;
      }

      // Backs off geometrically: the first answer matters most, and by the
      // tenth the resident has usually stopped watching. A QR on screen is the
      // exception — the resident is paying right now.
      delay = showingQr ? QR_DELAY_MS : Math.min(delay * 1.6, MAX_DELAY_MS);
      timer = setTimeout(() => void tick(), delay);
    }

    // Sets no state before its first `await`, so the effect body itself never
    // triggers a synchronous re-render.
    void tick();

    // Back from the bank app: ask now rather than at the next tick.
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && !finished) {
        if (timer) {
          clearTimeout(timer);
        }

        void tick();
      }
    });

    return () => {
      cancelled = true;
      sub.remove();

      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [attempt, reference]);

  /** The button, for a resident who does not want to wait for the next tick. */
  const checkNow = async () => {
    setChecking(true);

    try {
      const next = await getCheckoutStatus(reference);
      setStatus(next);
      if (isCheckoutFinished(next)) setDone(true);
      else toastSuccess("No payment yet", "This updates by itself once you pay.");
    } catch (caught) {
      toastError("Could not check", readApiError(caught));
    } finally {
      setChecking(false);
    }
  };

  const settled = status?.settled ?? false;
  const qr = !done && status?.qr ? status.qr : null;
  const header = <AppBar showBack title={qr ? "Scan to pay" : "Payment status"} />;

  /** Saves the QR as an image so a bank app can scan it from the gallery. */
  const saveQr = async () => {
    setSaving(true);

    try {
      const uri = await captureRef(qrRef, { format: "png", quality: 1, result: "tmpfile" });
      const saved = await saveSilently({
        fileName: `fonepay-qr-${status?.reference ?? "payment"}.png`,
        mimeType: "image/png",
        sourceUri: uri,
        subfolder: APP_NAME,
      });

      if (saved) {
        toastSuccess("QR saved", "Open your bank app and scan it from your gallery.");
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: "image/png" });
      } else {
        toastError("Could not save the QR", "Take a screenshot instead.");
      }
    } catch (caught) {
      toastError("Could not save the QR", readApiError(caught));
    } finally {
      setSaving(false);
    }
  };

  const openBank = async (bank: NonNullable<typeof qr>["banks"][number]) => {
    setBanksOpen(false);

    if (!(await openBankApp(bank))) {
      toastError(`${bank.name} app didn't open`, "Save the QR and scan it from your bank app instead.");
    }
  };

  if (qr && status) {
    return (
      <Screen header={header} scroll>
        <View className="items-center gap-4 pt-1">
          <Card className="w-full items-center gap-3">
            <WalletMark name="FONEPAY" size={36} />
            <Text variant="caption">{qr.banks.length > 0 ? "Checkout by Fonepay" : "Fonepay"}</Text>
            {/* Captured for "Save QR"; collapsable off so Android keeps a native view to snapshot. */}
            <View
              accessibilityLabel={`Fonepay QR for ${status.reference}`}
              className="overflow-hidden rounded-lg bg-white p-2"
              collapsable={false}
              ref={qrRef}
            >
              <Qr paper size={240} text={qr.payload} />
            </View>
            <Money value={status.amount} />
            <Text className="text-center" variant="muted">
              Scan with any bank app or wallet. The amount is already in it.
            </Text>
            {qr.banks.length === 0 ? (
              <Text className="text-center" variant="caption">{FONEPAY_SAME_PHONE}</Text>
            ) : null}
            {status.sandbox ? <Badge label="Test mode — no real money" tone="warning" /> : null}
          </Card>

          <View className="w-full gap-2">
            {qr.banks.length > 0 ? (
              <Button label="Open my bank app" onPress={() => setBanksOpen(true)} />
            ) : null}
            <Button
              label="Save QR to phone"
              loading={saving}
              onPress={() => void saveQr()}
              variant={qr.banks.length > 0 ? "outline" : "primary"}
            />
          </View>

          <Card className="w-full gap-2">
            <View className="flex-row items-center gap-2">
              <ActivityIndicator color={colors.primary} size="small" />
              <Text className="flex-1" variant="caption">Waiting for your payment. This updates by itself.</Text>
              <Button label="Check status" loading={checking} onPress={() => void checkNow()} size="sm" variant="ghost" />
            </View>
          </Card>
        </View>

        <Sheet onClose={() => setBanksOpen(false)} open={banksOpen} title="Open your bank app">
          <View className="pb-3">
            <Input autoCorrect={false} label="Search your bank" onChangeText={setBankQuery} value={bankQuery} />
          </View>
          <Card padding="px-0 py-1">
            {qr.banks
              .filter((bank) => bank.name.toLowerCase().includes(bankQuery.trim().toLowerCase()))
              .map((bank) => (
                <SheetRow
                  key={bank.name}
                  label={bank.name}
                  leading={
                    bank.icon ? (
                      <Image contentFit="contain" source={{ uri: bank.icon }} style={{ height: 32, width: 32 }} />
                    ) : undefined
                  }
                  onPress={() => void openBank(bank)}
                />
              ))}
          </Card>
        </Sheet>
      </Screen>
    );
  }

  if (!status && error) {
    return (
      <Screen header={header}>
        <ErrorState message={error} onRetry={() => setAttempt((n) => n + 1)} />
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        done ? (
          <Button
            label={settled ? "Done" : "Back to the invoice"}
            onPress={() =>
              status ? router.replace(`/invoice/${status.invoiceId}`) : router.back()
            }
          />
        ) : undefined
      }
      header={header}
    >
      <View className="flex-1 items-center justify-center gap-4">
        <View className="items-center gap-3">
          {done ? (
            <Glyph
              color={settled ? colors.success : colors.warning}
              name={settled ? "checkmark-circle" : "alert-circle"}
              size={64}
            />
          ) : (
            <ActivityIndicator color={colors.primary} size="large" />
          )}

          <Text className="text-center" variant="title">
            {settled
              ? "Payment received"
              : done
                ? "This QR is closed"
                : "Confirming your payment"}
          </Text>

          <Text className="text-center" variant="muted">
            {settled
              ? "Your bill is updated and your hostel has been told. Nothing else to do."
              : done
                ? "It ran out of time, or the bill was paid another way. If you did pay it, we still find it and tell you."
                : "Checking with the provider. This usually takes a few seconds."}
          </Text>
        </View>

        {/*
          `<FactRow>`, not three hand-rolled label/value rows.

          `NOTES.md` §8 — a detail screen's facts are a two-column label/value
          grid, and this kit's `<FactRow>` is that idea — and the version here
          was the component re-typed three times without the one thing it
          actually carries: a value that **wraps** rather than being squeezed.
          On a 320dp phone the right-hand column is about 150dp, which a long
          reference does not fit in, so the row that matters most to a resident
          chasing a payment was the one being truncated.
        */}
        {status ? (
          <Card className="w-full gap-2">
            <FactRow label="Amount" value={<Money value={status.amount} />} />
            <FactRow label="Provider" value={humanizeEnum(status.provider)} />
            <FactRow label="Reference" value={status.reference} />

            {status.sandbox ? (
              <Badge label="Test mode — no real money" tone="warning" />
            ) : null}
          </Card>
        ) : null}

        {status?.receiptId ? <ReceiptButton receiptId={status.receiptId} /> : null}

        {done && !settled && status ? (
          <Button
            label="Submit proof instead"
            onPress={() => router.replace(`/invoice/${status.invoiceId}/claim`)}
            variant="outline"
          />
        ) : null}
      </View>
    </Screen>
  );
}

function ReceiptButton({ receiptId }: { receiptId: string }) {
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);

    try {
      await downloadToDevice({
        extension: "pdf",
        fileName: `receipt-${receiptId}`,
        label: "Receipt",
        mimeType: "application/pdf",
        url: receiptPdfUrl(receiptId),
      });
    } catch (caught) {
      toastError("Could not open the receipt", readApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  return <Button icon="receipt" label="Get receipt" loading={busy} onPress={() => void save()} variant="outline" />;
}
