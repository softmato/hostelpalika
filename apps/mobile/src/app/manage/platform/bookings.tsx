import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Figures, Quiet, Rows, Section, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useAppSelector } from "@/hooks/redux";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openAssetViewer } from "@/lib/asset-viewer";
import { openConfirm } from "@/lib/confirm";
import { fileAssetUrl } from "@/lib/finance-api";
import { formatMoney } from "@/lib/format";
import {
  type BookingPaymentToCheck,
  type BookingTransfer,
  listBookingPayments,
  listBookingTransfers,
  listPendingPayoutAccounts,
  listPlatformBookings,
  markTransferSent,
  type PayoutAccountForReview,
  type PlatformBooking,
  type RevealedAccount,
  revealPayoutAccount,
  revealTransferAccount,
  reviewBookingPayment,
  reviewPayoutAccount,
  statusLabel,
} from "@/lib/platform-admin-api";
import { cancelBooking, listPausedHostels, type PausedHostel, pauseHostelBookings } from "@/lib/platform-owner-api";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Bookings — the two queues HostelPalika promised to work on time (docs/BOOKINGS.md):
 * booking screenshots to check, then refunds and payouts to send by hand. The
 * full account number is revealed on request only (audited server-side), copied,
 * and the transfer is closed with the bank's transaction ID. Below the queues:
 * the hostels' payout accounts to verify (a payout cannot go to an unverified
 * one) and the latest bookings, so the screen is never only "nothing to do".
 */

const loadRecent = () => listPlatformBookings("all");

const BOOKING_TINT: Record<string, "brand" | "danger" | "neutral" | "success" | "warning"> = {
  AWAITING_HOSTEL: "warning",
  AWAITING_PAYMENT: "warning",
  CANCELLED: "neutral",
  CHECKED_IN: "success",
  CONFIRMED: "brand",
  DECLINED: "danger",
  EXPIRED: "neutral",
  PAYMENT_IN_REVIEW: "warning",
};
export default function PlatformBookingsScreen() {
  const payments = useResource(listBookingPayments, { cacheKey: "platform:bookings:payments" });
  const transfers = useResource(listBookingTransfers, { cacheKey: "platform:bookings:transfers" });
  const accounts = useResource(listPendingPayoutAccounts, { cacheKey: "platform:bookings:payout-accounts:pending" });
  const recent = useResource(loadRecent, { cacheKey: "platform:bookings:all" });
  const paused = useResource(listPausedHostels, { cacheKey: "platform:bookings:paused" });
  const [open, setOpen] = useState<BookingTransfer | null>(null);
  const [booking, setBooking] = useState<PlatformBooking | null>(null);
  const [account, setAccount] = useState<PayoutAccountForReview | null>(null);
  const dates = useDates();

  const toSend = (transfers.data ?? []).reduce((sum, row) => sum + row.amount, 0);
  const refresh = () => {
    payments.refresh();
    transfers.refresh();
    accounts.refresh();
    recent.refresh();
    paused.refresh();
  };

  const resume = (row: PausedHostel) =>
    openConfirm({
      confirmLabel: "Resume",
      message: row.reason || "People can book it again.",
      onConfirm: async () => {
        try {
          await pauseHostelBookings(row.id, false);
          toastSuccess("Bookings resumed", row.name);
          paused.refresh();
        } catch (error) {
          toastError("Not saved", readApiError(error));
        }
      },
      title: `Resume bookings for ${row.name}?`,
    });

  return (
    <Screen header={<AppBar actions={<Button icon="settings" label="Settings" onPress={() => router.push("/manage/platform/booking-settings")} size="sm" variant="ghost" />} showBack title="Bookings" />} onRefresh={refresh} refreshing={payments.refreshing || transfers.refreshing} scroll>
      <View className="gap-6 pt-2">
        <Figures
          items={[
            { label: "To check", loading: payments.loading, tone: payments.data?.length ? "warning" : undefined, value: payments.data?.length },
            { label: "To send", loading: transfers.loading, tone: transfers.data?.length ? "warning" : undefined, value: transfers.data?.length },
            { label: "Amount out", loading: transfers.loading, value: formatMoney(toSend) },
          ]}
        />

        <Section count={payments.data?.length} title="Screenshots to check">
          {payments.loading ? (
            <SkeletonRows rows={2} />
          ) : !payments.data?.length ? (
            <Quiet>{payments.error ?? "No booking payment is waiting."}</Quiet>
          ) : (
            <Rows inset={false}>
              {payments.data.map((payment) => (
                <PaymentItem key={payment.id} onDone={refresh} payment={payment} />
              ))}
            </Rows>
          )}
        </Section>

        <Section count={transfers.data?.length} title="Money to send">
          {transfers.loading ? (
            <SkeletonRows rows={2} />
          ) : !transfers.data?.length ? (
            <Quiet>{transfers.error ?? "No refund or payout is due."}</Quiet>
          ) : (
            <Rows>
              {transfers.data.map((row) => (
                <TintRow
                  icon={row.kind === "REFUND" ? "arrow-undo" : "send"}
                  key={row.id}
                  onPress={() => setOpen(row)}
                  subtitle={[row.kind === "REFUND" ? `Refund to ${row.guestName}` : "Payout", row.bookingCode, row.dueSince ? `due ${dates.ago(row.dueSince)}` : null].filter(Boolean).join(" · ")}
                  title={row.hostelName}
                  tone={row.blocked ? "danger" : row.kind === "REFUND" ? "warning" : "brand"}
                  value={formatMoney(row.amount)}
                />
              ))}
            </Rows>
          )}
        </Section>

        <Section count={accounts.data?.length} title="Payout accounts to verify">
          {accounts.loading ? (
            <SkeletonRows rows={2} />
          ) : !accounts.data?.length ? (
            <Quiet>{accounts.error ?? "Every hostel's payout account is checked."}</Quiet>
          ) : (
            <Rows>
              {accounts.data.map((row) => (
                <TintRow
                  icon="card"
                  key={row.hostelId}
                  onPress={() => setAccount(row)}
                  subtitle={[row.methodLabel, row.holderName, row.maskedNumber].filter(Boolean).join(" · ")}
                  title={row.hostelName}
                  tone={row.sharedWith.length ? "danger" : "warning"}
                />
              ))}
            </Rows>
          )}
        </Section>

        {paused.data?.length ? (
          <Section count={paused.data.length} title="Bookings paused">
            <Rows>
              {paused.data.map((row) => (
                <TintRow
                  icon="pause-circle"
                  key={row.id}
                  onPress={() => resume(row)}
                  subtitle={[row.automatic ? "Strikes" : "By us", dates.ago(row.pausedAt), row.reason].filter(Boolean).join(" · ")}
                  title={row.name}
                  tone="warning"
                />
              ))}
            </Rows>
          </Section>
        ) : null}

        <Section count={recent.data?.bookings.length} title="Latest bookings">
          {recent.loading ? (
            <SkeletonRows rows={4} />
          ) : !recent.data?.bookings.length ? (
            <Quiet tone="neutral">{recent.error ?? "No booking yet."}</Quiet>
          ) : (
            <Rows>
              {recent.data.bookings.slice(0, 40).map((row) => (
                <TintRow
                  icon="bed"
                  key={row.id}
                  onPress={() => setBooking(row)}
                  subtitle={[row.guest.name, row.code, dates.ago(row.createdAt)].filter(Boolean).join(" · ")}
                  title={row.hostel.name}
                  tone={BOOKING_TINT[row.status] ?? "neutral"}
                  value={statusLabel(row.status)}
                />
              ))}
            </Rows>
          )}
        </Section>
      </View>

      <PayoutAccountSheet
        account={account}
        onClose={() => setAccount(null)}
        onDone={() => {
          setAccount(null);
          accounts.refresh();
        }}
      />

      <Sheet onClose={() => setBooking(null)} open={booking !== null} title={booking ? `Booking ${booking.code}` : ""}>
        {booking ? (
          <BookingActions
            booking={booking}
            key={booking.id}
            onDone={() => {
              setBooking(null);
              refresh();
            }}
          />
        ) : null}
      </Sheet>

      <TransferSheet
        onClose={() => setOpen(null)}
        onSent={() => {
          setOpen(null);
          transfers.refresh();
        }}
        transfer={open}
      />
    </Screen>
  );
}

/** Both steps are read by people: the reason goes to the hostel, and on a cancel to the guest too. */
function BookingActions({ booking, onDone }: { booking: PlatformBooking; onDone: () => void }) {
  const dates = useDates();
  const [asking, setAsking] = useState<"cancel" | "pause" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const cancellable = booking.status === "AWAITING_HOSTEL" || booking.status === "CONFIRMED";

  async function submit() {
    setBusy(true);
    try {
      if (asking === "cancel") await cancelBooking(booking.id, reason.trim());
      else await pauseHostelBookings(booking.hostel.id, true, reason.trim());
      toastSuccess(asking === "cancel" ? "Cancelled with a full refund" : "Bookings paused", booking.hostel.name);
      onDone();
    } catch (error) {
      toastError("That did not go through", readApiError(error));
      setBusy(false);
    }
  }

  return (
    <View className="gap-4 pb-2">
      <View>
        <FactRow label="Guest" value={[booking.guest.name, booking.guest.phone].filter(Boolean).join(" · ")} />
        <FactRow label="Hostel" value={booking.hostel.name} />
        <FactRow label="Fee" value={formatMoney(booking.fee)} />
        {booking.plannedMoveIn ? <FactRow label="Moving in" value={dates.date(booking.plannedMoveIn)} /> : null}
        <FactRow label="Status" value={statusLabel(booking.status)} />
      </View>
      {asking ? (
        <>
          <Input
            autoFocus
            hint={asking === "cancel" ? "The guest and the hostel both read it." : "The hostel reads it."}
            label="Why"
            maxLength={500}
            multiline
            onChangeText={setReason}
            value={reason}
          />
          <Button
            disabled={reason.trim().length < 3}
            label={asking === "cancel" ? "Cancel and refund in full" : "Pause this hostel's bookings"}
            loading={busy}
            onPress={() => void submit()}
            variant="danger"
          />
        </>
      ) : (
        <View>
          {cancellable ? <TintRow icon="close-circle" onPress={() => setAsking("cancel")} title="Cancel with a full refund" tone="danger" /> : null}
          <TintRow icon="pause-circle" onPress={() => setAsking("pause")} title="Pause this hostel's bookings" tone="warning" />
        </View>
      )}
    </View>
  );
}

function PaymentItem({ onDone, payment }: { onDone: () => void; payment: BookingPaymentToCheck }) {
  const dates = useDates();
  const token = useAppSelector((state) => state.auth.accessToken);
  const [busy, setBusy] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState("");
  const [openedAt] = useState(Date.now);
  const late = new Date(payment.checkBy).getTime() < openedAt;

  async function review(approve: boolean) {
    if (!approve && note.trim().length < 3) {
      toastError("Say why", "The person reads this note.");
      return;
    }
    setBusy(true);
    try {
      await reviewBookingPayment(payment.id, approve, note);
      toastSuccess(approve ? "Approved — the hostel has been asked" : "Sent back to the person");
      onDone();
    } catch (error) {
      toastError("That did not go through", readApiError(error));
      setBusy(false);
    }
  }

  return (
    <View className="gap-3 py-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-base font-semibold" numberOfLines={1}>
            {payment.guest.name}
          </Text>
          <Text numberOfLines={1} variant="caption">
            {[payment.hostelName, payment.roomType, payment.bookingCode].join(" · ")}
          </Text>
        </View>
        <Text className="font-amount text-lg font-bold tabular-nums">{formatMoney(payment.amount)}</Text>
      </View>

      <Pressable
        accessibilityLabel="Payment screenshot"
        accessibilityRole="imagebutton"
        className="overflow-hidden rounded-2xl active:opacity-80"
        onPress={() => openAssetViewer([{ assetId: payment.proofAssetId, title: payment.guest.name }])}
      >
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          source={{ headers: token ? { Authorization: `Bearer ${token}` } : undefined, uri: fileAssetUrl(payment.proofAssetId) }}
          style={{ height: 200, width: "100%" }}
        />
      </Pressable>

      <View>
        {payment.reference ? <FactRow label="Reference" value={payment.reference} /> : null}
        <FactRow label="Sent" value={dates.ago(payment.submittedAt)} />
        <FactRow label="Check by" value={<Text className={`text-sm font-medium ${late ? "text-destructive" : "text-foreground"}`}>{dates.ago(payment.checkBy)}</Text>} />
        {payment.note ? <FactRow label="Their note" value={payment.note} /> : null}
      </View>

      {refusing ? <Input label="Why (they read this)" maxLength={500} multiline onChangeText={setNote} placeholder="e.g. The amount does not match" value={note} /> : null}

      <View className="flex-row gap-3">
        <View className="flex-1">
          {refusing ? (
            <Button disabled={busy} label="Back" onPress={() => setRefusing(false)} variant="ghost" />
          ) : (
            <Button disabled={busy} label="Refuse" onPress={() => setRefusing(true)} variant="outline" />
          )}
        </View>
        <View className="flex-1">
          {refusing ? (
            <Button disabled={busy} label="Send back" loading={busy} onPress={() => void review(false)} variant="danger" />
          ) : (
            <Button disabled={busy} label="Approve" loading={busy} onPress={() => void review(true)} />
          )}
        </View>
      </View>
    </View>
  );
}

function TransferSheet({ onClose, onSent, transfer }: { onClose: () => void; onSent: () => void; transfer: BookingTransfer | null }) {
  const [account, setAccount] = useState<RevealedAccount | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [transactionId, setTransactionId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  function close() {
    setAccount(null);
    setTransactionId("");
    setNote("");
    onClose();
  }

  async function reveal() {
    if (!transfer) return;
    setRevealing(true);
    try {
      setAccount(await revealTransferAccount(transfer.id));
    } catch (error) {
      toastError("Could not show the number", readApiError(error));
    } finally {
      setRevealing(false);
    }
  }

  async function sent() {
    if (!transfer) return;
    setBusy(true);
    try {
      await markTransferSent(transfer.id, transactionId, note);
      toastSuccess(`Marked sent — ${formatMoney(transfer.amount)}`);
      setAccount(null);
      setTransactionId("");
      setNote("");
      onSent();
    } catch (error) {
      toastError("Not marked sent", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  const destination = transfer?.destination;

  return (
    <Sheet onClose={close} open={transfer !== null} tall title={transfer ? `${transfer.kind === "REFUND" ? "Refund" : "Payout"} · ${formatMoney(transfer.amount)}` : ""}>
      {transfer ? (
        <View className="gap-4 pb-2">
          <View>
            <FactRow label={transfer.kind === "REFUND" ? "To" : "Hostel"} value={transfer.kind === "REFUND" ? transfer.guestName : transfer.hostelName} />
            <FactRow label="Booking" value={`${transfer.bookingCode} · ${transfer.roomType}`} />
            {destination ? (
              <>
                <FactRow label="Method" value={destination.methodLabel} />
                {destination.bankName ? <FactRow label="Bank" value={destination.bankName} /> : null}
                <FactRow label="Holder" value={destination.holderName} />
                <FactRow label="Number" value={account?.number ?? destination.maskedNumber} />
              </>
            ) : null}
          </View>

          {transfer.blocked ? (
            <Text className="text-sm text-destructive">
              {transfer.blocked === "NO_PAYOUT_ACCOUNT" ? "The hostel has not added a payout account yet." : "The hostel's payout account is not verified yet."}
            </Text>
          ) : (
            <>
              {account ? (
                <Button
                  icon="copy"
                  label="Copy number"
                  onPress={() => {
                    void Clipboard.setStringAsync(account.number);
                    toastSuccess("Number copied");
                  }}
                  variant="outline"
                />
              ) : (
                <Button icon="eye" label="Show full number" loading={revealing} onPress={() => void reveal()} variant="outline" />
              )}
              <Input autoCapitalize="characters" label="Transaction ID" onChangeText={setTransactionId} placeholder="From the bank or wallet" value={transactionId} />
              <Input label="Note (optional)" maxLength={500} onChangeText={setNote} value={note} />
              <Button disabled={transactionId.trim().length < 3} label="Mark sent" loading={busy} onPress={() => void sent()} />
            </>
          )}
        </View>
      ) : null}
    </Sheet>
  );
}

function PayoutAccountSheet({ account, onClose, onDone }: { account: PayoutAccountForReview | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState("");
  const [full, setFull] = useState<RevealedAccount | null>(null);
  const [revealing, setRevealing] = useState(false);

  const close = () => {
    setRefusing(false);
    setNote("");
    setFull(null);
    onClose();
  };

  async function reveal() {
    if (!account) return;
    setRevealing(true);
    try {
      setFull(await revealPayoutAccount(account.hostelId));
    } catch (error) {
      toastError("Number not shown", readApiError(error));
    } finally {
      setRevealing(false);
    }
  }

  async function review(approve: boolean) {
    if (!account) return;
    setBusy(true);
    try {
      await reviewPayoutAccount(account.hostelId, approve, note);
      toastSuccess(approve ? "Payout account verified" : "Sent back to the owner");
      setRefusing(false);
      setNote("");
      setFull(null);
      onDone();
    } catch (error) {
      toastError(approve ? "Not verified" : "Not sent back", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      footer={
        refusing ? (
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button disabled={busy} label="Back" onPress={() => setRefusing(false)} variant="ghost" />
            </View>
            <View className="flex-1">
              <Button disabled={busy || note.trim().length < 3} label="Send back" loading={busy} onPress={() => void review(false)} variant="danger" />
            </View>
          </View>
        ) : (
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button disabled={busy} label="Send back" onPress={() => setRefusing(true)} variant="outline" />
            </View>
            <View className="flex-1">
              <Button disabled={busy} label="Verify" loading={busy} onPress={() => void review(true)} />
            </View>
          </View>
        )
      }
      onClose={close}
      open={account !== null}
      title={account ? `${account.hostelName} · payout account` : ""}
    >
      {account ? (
        <View className="gap-3">
          <FactRow label="Method" value={account.methodLabel} />
          <FactRow label="Holder" value={account.holderName} />
          {account.bankName ? <FactRow label="Bank" value={[account.bankName, account.branch].filter(Boolean).join(", ")} /> : null}
          <FactRow label="Number" value={full?.number ?? account.maskedNumber} />
          {account.sharedWith.length ? (
            <Text className="text-sm text-destructive">Same number as {account.sharedWith.join(", ")}. Check before verifying.</Text>
          ) : null}
          {full ? (
            <Button
              icon="copy"
              label="Copy number"
              onPress={() => {
                void Clipboard.setStringAsync(full.number);
                toastSuccess("Copied");
              }}
              variant="outline"
            />
          ) : (
            <Button icon="eye" label="Show full number" loading={revealing} onPress={() => void reveal()} variant="outline" />
          )}
          {refusing ? <Input label="What the owner must fix" maxLength={500} multiline onChangeText={setNote} placeholder="At least 3 letters" value={note} /> : null}
        </View>
      ) : null}
    </Sheet>
  );
}
