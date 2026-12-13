import { roomTypeLabel } from "@hostel/constants/room-types";
import { router, useLocalSearchParams } from "expo-router";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { Linking, View } from "react-native";

import { DaysAwaySheet } from "@/components/manage/days-away-sheet";
import { MoveOutSheet } from "@/components/manage/move-out-sheet";
import { PaymentTrail } from "@/components/payment-trail";
import { EmailSuggestion } from "@/components/manage/applicant-form";
import { RoomPicker } from "@/components/manage/room-picker";
import { type RoomLayout, roomLine, roomsQuery, setResidentRoom } from "@/lib/rooms-api";
import { AppBar } from "@/components/ui/app-bar";
import { PersonAvatar } from "@/components/ui/avatar";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { DetailsFacts } from "@/components/manage/details-facts";
import { openAssetViewer } from "@/lib/asset-viewer";
import { Input } from "@/components/ui/input";
import { Chip, FactRow } from "@/components/ui/layout";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Money } from "@/components/ui/money";
import { Screen } from "@/components/ui/screen";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonCard, SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import {
  addEmergencyContact,
  addResidentGuardian,
  type ActivationIssue,
  deleteResident,
  issueActivationCode,
  type FeeScheduleData,
  saveMoveInChecklist,
  setResidentFee,
  setResidentStatus,
  updateResident,
  addResidentDocuments,
} from "@/lib/admin-manage-api";
import { ApplicantDocumentsPicker } from "@/components/manage/applicant-documents";
import { type ApplicantPhoto, photoPayload } from "@/lib/resident-details";
import { type AdminResidentRecord, adminQuery } from "@/lib/admin-queries";
import { readApiError } from "@/lib/api-contract";
import { humanizeEnum } from "@/lib/format";
import { openConfirm } from "@/lib/confirm";
import { billTitle, trailBills, unpaidBills } from "@/lib/desk-collect";
import { startOfDayIso, toDayInput } from "@/lib/manage-dates";
import { movesInLater } from "@/lib/admin-money";
import { toCheckIn } from "@/lib/admin-roster";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * One resident, and everything a hostel does to a tenancy.
 *
 * The roster tab used to end with "registering, moving someone in or out, and
 * issuing activation codes are done from the web portal". This is those, plus
 * the record itself, the contacts, the guardian login and the fee override.
 *
 * ## Three of these actions move a bed or money, and say so before they run
 *
 * - **Changing room type** moves a unit of vacancy between two types, and fails
 *   outright if the destination is full. It is not a label.
 * - **Moving out** is one button and one call: the server sets `MOVED_OUT`,
 *   frees the bed once and records the deposit decision. The status sheet no
 *   longer offers "Moved out", so there is no second door that skips the deposit.
 * - **Clearing the fee override** is `null`, not `0`. Zero is a deliberate free
 *   stay and the charge resolver honours it; null hands the resident back to the
 *   hostel's fee schedule. A form that treats an empty box as zero would quietly
 *   stop billing somebody.
 *
 * ## The activation code exists once
 *
 * Only its hash is stored. The plaintext comes back in the issuing response and
 * nowhere else, so this screen holds it on screen until dismissed and says
 * plainly that it cannot be looked up again. Email delivery is best-effort and
 * reports separately: a failed email does not invalidate the code.
 */

type Panel =
  | "activation"
  | "moveInDate"
  | "contact"
  | "email"
  | "fee"
  | "guardian"
  | "moveIn"
  | "moveOut"
  | "away"
  | "room"
  | "roomType"
  | "status"
  | null;

const STATUS_OPTIONS = [
  { description: "Registered, not checked in yet.", label: "Pending", value: "PENDING" },
  { description: "Living here now.", label: "Active", value: "ACTIVE" },
  {
    description: "Still on the roll, but access is withdrawn.",
    label: "Suspended",
    value: "SUSPENDED",
  },
  { description: "Gone. Their bed goes back to the pool.", label: "Checked out", value: "MOVED_OUT" },
] as const;

const DEPOSIT_LABELS: Record<string, string> = {
  APPROVED: "returned in full",
  FORFEITED: "kept",
  PARTIAL: "part returned",
  PENDING: "not settled yet",
};

/*
 * `ResidentData` and its six-request loader are `adminQuery.resident(id)` — see
 * `lib/admin-queries.ts`. The roster warms this key on touch-down of a row, so
 * the record is usually on its way before the screen is pushed.
 */

/**
 * One labelled block of facts inside the See details sheet.
 *
 * Not `Card` and not `SectionHeader`: a card inside a sheet is a panel inside a
 * panel, two borders deep for no gain, and the section header is sized for a
 * page. This is the sheet's own weight — a small heading with the rows under it,
 * separated by a hairline so eight sections read as eight rather than as forty
 * lines of label-and-value.
 */
function DetailSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <View className="gap-0.5">
      <Text className="pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </Text>
      <View className="rounded-2xl border border-border bg-card px-3 py-1">{children}</View>
    </View>
  );
}

function toNumber(value: string) {
  const parsed = Number(value.trim());

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export default function ManageResidentScreen() {
  const dates = useDates();
  // `?panel=moveOut` from Home's "Leaving today" opens the move-out sheet straight away.
  const { id, panel: openOn } = useLocalSearchParams<{ id: string; panel?: string }>();
  const query = adminQuery.resident(id);
  const data = useResource<AdminResidentRecord>(query.load, {
    cacheKey: query.key,
    topics: query.topics,
  });

  const [panel, setPanel] = useState<Panel>(openOn === "moveOut" ? "moveOut" : null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [issued, setIssued] = useState<ActivationIssue | null>(null);

  const resident = data.data?.resident ?? null;
  const layoutQuery = roomsQuery.layout();
  const feeQuery = adminQuery.feeSchedules();
  const layout = useResource<RoomLayout>(layoutQuery.load, {
    cacheKey: layoutQuery.key,
    topics: layoutQuery.topics,
  });

  /*
   * Memoised rather than a bare `??`: the fallback object is a fresh identity on
   * every render, and `openPanel` closes over it — so an unmemoised default
   * would re-create that callback on every keystroke in any sheet it opens.
   */
  const contacts = useMemo(
    () => data.data?.contacts ?? { emergencyContacts: [], guardians: [] },
    [data.data],
  );
  const roomTypes = data.data?.roomTypes ?? [];
  const ledger = data.data?.ledger ?? null;
  const moveOut = data.data?.moveOut ?? null;

  /* Every bill with money still against it: joining charges, then the months. */
  const arriving = resident ? toCheckIn(resident) : false;
  const billsOwed = useMemo(() => unpaidBills(ledger), [ledger]);

  const schedules = useResource<FeeScheduleData>(feeQuery.load, {
    cacheKey: feeQuery.key,
    topics: feeQuery.topics,
  });

  /* The rent this person is billed: their own rate, else the open rate card's line for their room type. */
  const fee = useMemo(() => {
    if (!resident) return 0;
    if (resident.monthlyFee > 0) return resident.monthlyFee;
    const open = schedules.data?.schedules.find((schedule) => schedule.effectiveTo === null);
    return (
      open?.rates.find((rate) => rate.roomType === resident.roomType)?.monthlyAmount ??
      schedules.data?.roomTypes.find((type) => type.roomType === resident.roomType)?.monthlyRent ??
      0
    );
  }, [resident, schedules.data]);

  const fullName = useMemo(
    () => (resident ? `${resident.firstName} ${resident.lastName}`.trim() : ""),
    [resident],
  );


  const { refresh } = data;

  const openPanel = useCallback(
    (next: Panel) => {
      if (!resident) {
        return;
      }

      if (next === "roomType") {
        setForm({ roomType: resident.roomType });
      }

      if (next === "moveInDate") {
        setForm({ moveInDate: toDayInput(resident.moveInDate) });
      }

      if (next === "fee") {
        setForm({ monthlyFee: resident.monthlyFee ? String(resident.monthlyFee) : "", reason: "" });
      }

      if (next === "status") {
        setForm({ status: resident.status });
      }

      if (next === "email") {
        setForm({ email: resident.email ?? "" });
      }

      if (next === "guardian") {
        setForm({ firstName: "", lastName: "", phone: "", relation: "" });
        setFlags({ isPrimary: contacts.guardians.length === 0 });
      }

      if (next === "contact") {
        setForm({ name: "", phone: "", relation: "" });
        setFlags({ isPrimary: contacts.emergencyContacts.length === 0 });
      }

      if (next === "moveIn") {
        const checklist = data.data?.moveIn;

        setForm({
          bedCondition: checklist?.bedCondition ?? "",
          depositAmount: String(checklist?.depositAmount ?? resident.depositAmount ?? 0),
          documentsCollected: (checklist?.documentsCollected ?? []).join(", "),
          itemsProvided: (checklist?.itemsProvided ?? []).join(", "),
          roomCondition: checklist?.roomCondition ?? "",
        });
        setFlags({ rulesAccepted: checklist?.rulesAccepted ?? false });
      }

      if (next === "activation") {
        setIssued(null);
        setFlags({ sendEmail: Boolean(resident.email) });
      }

      setPanel(next);
    },
    [contacts, data.data, resident],
  );

  const run = useCallback(
    async (work: () => Promise<void>, success: string, close = true) => {
      setBusy(true);

      try {
        await work();
        toastSuccess(success);

        if (close) {
          setPanel(null);
        }

        await refresh();
      } catch (error) {
        toastError("That did not work", readApiError(error));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  const saveFee = useCallback(
    (clear: boolean) => {
      void run(
        () =>
          setResidentFee({
            monthlyFee: clear ? null : toNumber(form.monthlyFee ?? "0"),
            reason: form.reason?.trim() || undefined,
            residentIds: [id],
          }),
        clear ? "Back on the fee schedule" : "Fee set",
      );
    },
    [form, id, run],
  );

  const issueCode = useCallback(async () => {
    setBusy(true);

    try {
      const result = await issueActivationCode(id, {
        reissue: true,
        sendEmail: flags.sendEmail ?? false,
      });

      setIssued(result);
      await refresh();
    } catch (error) {
      toastError("Could not issue a code", readApiError(error));
    } finally {
      setBusy(false);
    }
  }, [flags.sendEmail, id, refresh]);

  if (data.loading) {
    return (
      <Screen header={<AppBar accent centerTitle showBack title="Resident" />}>
        <View className="gap-4 pt-1">
          <SkeletonCard rows={3} />
          <SkeletonRows rows={3} />
        </View>
      </Screen>
    );
  }

  if (data.error || !resident) {
    return (
      <Screen header={<AppBar accent centerTitle showBack title="Resident" />}>
        <ErrorState message={data.error ?? "Not found"} onRetry={data.reload} />
      </Screen>
    );
  }

  return (
    <Screen
      header={<AppBar accent centerTitle showBack subtitle={roomTypeLabel(resident.roomType)} title={fullName} />}
      onRefresh={data.refresh}
      refreshing={data.refreshing}
      scroll
    >
      <View className="gap-5 pt-1">
        <Card className="gap-3">
          <View className="flex-row items-center gap-3">
            {/*
              Their own photograph — the one they put on their ID card, which is
              the picture this product shows for a person everywhere. It is what
              lets a warden check the record in their hand against the person in
              front of them; the initial circle is the fallback for the majority
              who have not uploaded one.
            */}
            <PersonAvatar
              image={resident.photo ?? resident.account?.image}
              name={fullName}
              size="lg"
            />

            <View className="flex-1">
              <Text variant="subtitle">{fullName}</Text>
              <Text variant="caption">{resident.email || resident.phone}</Text>
            </View>

            {arriving ? <Badge label="To check in" tone="warning" /> : <StatusPill status={resident.status} />}
          </View>

          {arriving ? (
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Button
                  label={movesInLater(resident.moveInDate) ? "Check in today" : "Check in"}
                  loading={busy}
                  onPress={() => void run(() => setResidentStatus(id, "ACTIVE"), "Checked in")}
                />
              </View>
              <View className="flex-1">
                <Button label="Change date" onPress={() => openPanel("moveInDate")} variant="secondary" />
              </View>
            </View>
          ) : null}

          <View className="flex-row flex-wrap gap-2">
            {resident.phone ? (
              <Chip
                icon="call"
                label={resident.phone}
                onPress={() => void Linking.openURL(`tel:${resident.phone}`)}
                tone="brand"
              />
            ) : null}
            <Chip icon="bed" label={roomTypeLabel(resident.roomType)} />
            {resident.roomNumber ? (
              <Chip icon="business" label={roomLine({ floor: resident.floor, number: resident.roomNumber }) ?? ""} tone="brand" />
            ) : null}
            <Chip icon="person" label={humanizeEnum(resident.residentType)} />
            <Chip
              icon="calendar"
              label={`${arriving ? "Moves in" : "Since"} ${dates.date(resident.moveInDate)}`}
            />
            {resident.userId ? null : (
              <Badge label="No app account yet" tone="warning" />
            )}
            {resident.account && resident.account.signedIn === false ? (
              <Badge label="Not signed in yet" tone="warning" />
            ) : null}
          </View>

          <View className="gap-1 border-t border-border pt-3">
            <FactRow
              label="Monthly fee"
              value={
                resident.specialFee ? (
                  <View className="items-end">
                    <Money value={resident.specialFee.amount} />
                    <Text variant="caption">{`Special · ${resident.specialFee.reason || "no reason given"}`}</Text>
                  </View>
                ) : (
                  <View className="items-end">
                    <Money value={fee} />
                    <Text variant="caption">{resident.monthlyFee > 0 ? "Own rate" : "From the rate card"}</Text>
                  </View>
                )
              }
            />
            <FactRow label="Deposit" value={<Money value={resident.depositAmount} />} />
          </View>
        </Card>

        <View className="gap-4">
        <DetailSection title="Who they are">
          <FactRow
            label="Phone"
            value={
              resident.phone ? (
                <Chip
                  icon="call"
                  label={resident.phone}
                  onPress={() => void Linking.openURL(`tel:${resident.phone}`)}
                  tone="brand"
                />
              ) : (
                <Text variant="muted">Not on file</Text>
              )
            }
          />
          <FactRow
            label="Email"
            value={resident.email || <Text variant="muted">Not on file</Text>}
          />
          <FactRow label="They are a" value={humanizeEnum(resident.residentType)} />
        </DetailSection>

        {/* Their admission form — typed at the desk, sent through the Form QR, or read off their ID card. */}
        <DetailsFacts details={resident.details} variant="sheet" />

        {/* Always shown, so staff know where an ID lands once it is uploaded. */}
        <DetailSection title="Documents">
          {resident.documents?.length ? (
            resident.documents.map((document, index) => (
              <FactRow
                key={document.assetId}
                label={document.label}
                value={
                  <Chip
                    icon="eye"
                    label="Open"
                    onPress={() =>
                      openAssetViewer(
                        resident.documents!.map((item) => ({
                          assetId: item.assetId,
                          caption: item.label,
                          title: item.label,
                        })),
                        index,
                      )
                    }
                    tone="brand"
                  />
                }
              />
            ))
          ) : (
            <StaffIdUpload onSaved={data.refresh} residentId={resident.id} />
          )}
        </DetailSection>

        <DetailSection title="Their tenancy">
          <FactRow label="Room type" value={roomTypeLabel(resident.roomType)} />
          <FactRow label={arriving ? "Moves in" : "Checked in"} value={dates.date(resident.moveInDate)} />
          {resident.billsOn ? <FactRow label="Billing" value={resident.billsOn} /> : null}
          {resident.leavingOn ? (
            <FactRow
              label="Leaving on"
              value={`${dates.date(resident.leavingOn)}${resident.leavingReason ? ` · ${resident.leavingReason}` : ""}`}
            />
          ) : null}
          <FactRow label="Status" value={humanizeEnum(resident.status)} />
          {resident.createdAt ? (
            <FactRow label="On the roll since" value={dates.date(resident.createdAt)} />
          ) : null}
        </DetailSection>

        {/*
          The money, which is what this panel gets opened for as often as the
          phone number. Both figures come from the ledger route — totalled by
          the server across every invoice since check-in, rather than added up
          here from the one month the Money tab happens to be showing.
        */}
        <DetailSection title="What they have paid">
          {ledger ? (
            <>
              <FactRow label="Paid so far" value={<Money value={ledger.totals.paid} />} />
              <FactRow
                label="Still owed"
                value={
                  ledger.totals.outstanding > 0 ? (
                    <Money owed value={ledger.totals.outstanding} />
                  ) : (
                    <Text className="text-sm font-medium text-success">
                      Nothing outstanding
                    </Text>
                  )
                }
              />
              <FactRow
                label="Months settled"
                value={`${ledger.totals.monthsPaid} of ${ledger.totals.monthsBilled}`}
              />
              {billsOwed.length > 0 ? (
                <FactRow
                  label={billsOwed.length === 1 ? "Bill still open" : "Bills still open"}
                  value={billsOwed.map((bill) => billTitle(bill, dates.period)).join(", ")}
                />
              ) : null}
            </>
          ) : (
            <Text variant="muted">{"No payments permission."}</Text>
          )}

          <FactRow
            label="Monthly fee"
            value={
              <Money value={fee} />
            }
          />
          <FactRow label="Deposit held" value={<Money value={resident.depositAmount} />} />
        </DetailSection>

        </View>

        {/*
          Every bill and what was paid on it, newest first — admission fee and
          deposit with the months. From the same ledger the totals above come from.
        */}
        {ledger && trailBills(ledger).length > 0 ? (
          <View className="gap-2">
            <SectionHeader title="Bills & payments" />
            <PaymentTrail ledger={ledger} />
          </View>
        ) : null}

        <View>
          <SectionHeader title="The record" />
          <Card padding="px-4 py-1">
            {layout.data?.tracking && layout.data.rooms.length > 0 && resident.status !== "MOVED_OUT" ? (
              <>
                <ListRow
                  icon="business"
                  onPress={() => setPanel("room")}
                  subtitle={roomLine({ floor: resident.floor, number: resident.roomNumber }) ?? "No room yet — pick one"}
                  title="Floor & room"
                />
                <RowDivider inset />
              </>
            ) : null}
            <ListRow
              icon="bed"
              onPress={() => openPanel("roomType")}
              subtitle={roomTypeLabel(resident.roomType)}
              title="Room type"
            />
            <RowDivider inset />
            <ListRow
              icon="swap-horizontal"
              onPress={() => openPanel("status")}
              subtitle={humanizeEnum(resident.status)}
              title="Status"
            />
            <RowDivider inset />
            <ListRow
              icon="mail"
              onPress={() => openPanel("email")}
              subtitle={resident.account?.email || resident.email || "Not on file"}
              title="Login email"
            />
            <RowDivider inset />
            <ListRow
              icon="cash"
              onPress={() => openPanel("fee")}
              subtitle={
                resident.specialFee
                  ? `Special fee · ${resident.specialFee.reason || "no reason given"}`
                  : `Rs ${fee.toLocaleString("en-IN")} a month · ${resident.monthlyFee > 0 ? "own rate" : "rate card"}`
              }
              title="Monthly fee"
            />
            {resident.status !== "MOVED_OUT" ? (
              <>
                <RowDivider inset />
                <ListRow
                  icon="airplane"
                  onPress={() => setPanel("away")}
                  subtitle="Home or holiday — money off their bill"
                  title="Days away"
                />
              </>
            ) : null}
            <RowDivider inset />
            <ListRow
              icon="qr-code"
              onPress={() => openPanel("activation")}
              subtitle={
                resident.userId
                  ? "They already have an account — this issues a fresh code"
                  : "Lets them sign in to the app for the first time"
              }
              title="Activation code"
            />
          </Card>
        </View>

        <View>
          <SectionHeader
            subtitle="What was handed over, and what came back"
            title="Checking in and out"
          />
          <Card padding="px-4 py-1">
            <ListRow
              icon="log-in"
              onPress={() => openPanel("moveIn")}
              subtitle={
                data.data?.moveIn?.completedAt
                  ? `Recorded ${dates.date(data.data.moveIn.completedAt)}`
                  : "Not recorded yet"
              }
              title="Check-in checklist"
            />
            {moveOut?.completedAt ? (
              <>
                <RowDivider inset />
                <ListRow
                  icon="log-out"
                  onPress={() => openPanel("moveOut")}
                  subtitle={`${dates.date(moveOut.completedAt)} · Deposit ${
                    DEPOSIT_LABELS[moveOut.depositRefundDecision] ?? "not settled yet"
                  }`}
                  title="Checked out"
                />
              </>
            ) : null}
          </Card>
        </View>

        <View>
          <SectionHeader
            action={
              <Button
                label="Add"
                onPress={() => openPanel("guardian")}
                size="sm"
                variant="outline"
              />
            }
            subtitle="Who the hostel calls, and who may sign in on their behalf"
            title="Guardians"
          />
          <Card className="gap-3">
            {contacts.guardians.length === 0 ? (
              <Text variant="muted">{"No guardian yet."}</Text>
            ) : (
              contacts.guardians.map((guardian) => (
                <View className="gap-2" key={guardian.id}>
                  <View className="flex-row items-center gap-2">
                    <View className="flex-1">
                      <Text variant="label">
                        {`${guardian.firstName} ${guardian.lastName}`.trim()}
                      </Text>
                      <Text variant="caption">
                        {`${guardian.relation}${guardian.email ? ` · ${guardian.email}` : ""}`}
                      </Text>
                    </View>
                    {guardian.isPrimary ? <Badge label="Primary" tone="info" /> : null}
                  </View>

                  <View className="flex-row flex-wrap gap-2">
                    {guardian.phone ? (
                      <Chip
                        icon="call"
                        label={guardian.phone}
                        onPress={() => void Linking.openURL(`tel:${guardian.phone}`)}
                        tone="brand"
                      />
                    ) : null}
                  </View>
                </View>
              ))
            )}
          </Card>
        </View>

        <View>
          <SectionHeader
            action={
              <Button
                label="Add"
                onPress={() => openPanel("contact")}
                size="sm"
                variant="outline"
              />
            }
            subtitle="Called in an emergency, in this order"
            title="Emergency contacts"
          />
          <Card className="gap-2">
            {contacts.emergencyContacts.length === 0 ? (
              <Text variant="muted">Nobody listed.</Text>
            ) : (
              contacts.emergencyContacts.map((contact) => (
                <View className="flex-row items-center gap-2" key={contact.id}>
                  <View className="flex-1">
                    <Text variant="label">{contact.name}</Text>
                    <Text variant="caption">{contact.relation}</Text>
                  </View>
                  {contact.isPrimary ? <Badge label="First" tone="info" /> : null}
                  <Chip
                    icon="call"
                    label={contact.phone}
                    onPress={() => void Linking.openURL(`tel:${contact.phone}`)}
                    tone="brand"
                  />
                </View>
              ))
            )}
          </Card>
        </View>

        {resident.status !== "MOVED_OUT" ? (
          <Button
            icon="log-out"
            label="Check out"
            onPress={() => openPanel("moveOut")}
            variant="danger"
          />
        ) : null}

        {/* For a record entered by mistake; a real departure is Move out. */}
        <Button
          icon="trash"
          label="Remove resident"
          onPress={() =>
            openConfirm({
              confirmLabel: "Remove",
              destructive: true,
              message: `${`${resident.firstName} ${resident.lastName}`.trim()}'s bed is freed and they disappear from every list in this hostel.`,
              onConfirm: async () => {
                try {
                  await deleteResident(resident.id);
                  toastSuccess("Resident removed");
                  router.back();
                } catch (error) {
                  toastError("Could not remove", readApiError(error));
                }
              },
              pin: true,
              title: "Remove this resident?",
            })
          }
          variant="ghost"
        />
      </View>


      {/* ------------------------------------------------------------------ */}
      {/*
        Room type stayed writable when the rest of that form did not, because it
        is not a fact about the person: it says which pool of beds this tenancy
        is spending. The server takes a bed off the destination type and hands
        one back to the old one, and refuses outright if the destination is full.
      */}
      <Sheet
        footer={
          <Button
            label="Move them"
            loading={busy}
            onPress={() =>
              void run(
                () => updateResident(id, { roomType: form.roomType }),
                "Room type changed",
              )
            }
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "roomType"}
        title="Room type"
      >
        <View className="gap-3 pb-2">
          <Select
            hint="Moving a bed between room types fails if the new one is full."
            label="Room type"
            onChange={(roomType) => setForm((prev) => ({ ...prev, roomType }))}
            options={roomTypes.map((value) => ({ label: value, value }))}
            value={form.roomType ?? null}
          />
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      {/*
        The login email. The server moves their login with it: the old address
        loses this hostel, the new one is linked and emailed "you can sign in".
        So a typo made at admission is fixed here, not by a new record.
      */}
      <Sheet
        footer={
          <Button
            label="Change login email"
            loading={busy}
            onPress={() => {
              const next = (form.email ?? "").trim().toLowerCase();
              const current = resident.account?.email || resident.email || "";
              if (!/^\S+@\S+\.\S+$/.test(next)) {
                toastError("Check the email", "Write the full address, like name@gmail.com.");
                return;
              }
              if (next === current.toLowerCase()) {
                setPanel(null);
                return;
              }
              openConfirm({
                confirmLabel: "Move login",
                message: current
                  ? `${current} loses access to this hostel. ${next} becomes their login and gets a sign-in email.${resident.account?.signedIn ? " They have already signed in with the old address." : ""}`
                  : `${next} becomes their login and gets a sign-in email.`,
                onConfirm: () => run(() => updateResident(id, { email: next }), "Login email changed"),
                title: "Move their login?",
              });
            }}
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "email"}
        title="Login email"
      >
        <View className="gap-3 pb-2">
          <Input
            autoCapitalize="none"
            hint="They log in with this. Check the spelling with them."
            keyboardType="email-address"
            label="Email"
            onChangeText={(email: string) => setForm((prev) => ({ ...prev, email }))}
            placeholder="name@gmail.com"
            value={form.email ?? ""}
          />
          <EmailSuggestion onPick={(email) => setForm((prev) => ({ ...prev, email }))} value={form.email ?? ""} />
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={
          <Button
            disabled={!startOfDayIso(form.moveInDate ?? "")}
            label="Save date"
            loading={busy}
            onPress={() =>
              void run(
                () => updateResident(id, { moveInDate: startOfDayIso(form.moveInDate ?? "") ?? undefined }),
                "Date changed",
              )
            }
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "moveInDate"}
        title="Moves in on"
      >
        <View className="gap-3 pb-2">
          <Input
            hint={startOfDayIso(form.moveInDate ?? "") ? dates.date(startOfDayIso(form.moveInDate ?? "")) : "YYYY-MM-DD"}
            keyboardType="numbers-and-punctuation"
            label="Date"
            onChangeText={(moveInDate) => setForm((prev) => ({ ...prev, moveInDate }))}
            placeholder="YYYY-MM-DD"
            value={form.moveInDate ?? ""}
          />
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={
          <Button
            label="Set status"
            loading={busy}
            onPress={() =>
              void run(
                () =>
                  setResidentStatus(
                    id,
                    (form.status ?? "ACTIVE") as "PENDING" | "ACTIVE" | "SUSPENDED" | "MOVED_OUT",
                  ),
                "Status changed",
              )
            }
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "status"}
        title="Status"
      >
        <View className="gap-3 pb-2">
          <Select
            label="They are"
            onChange={(status) => setForm((prev) => ({ ...prev, status }))}
            options={
              resident.status === "MOVED_OUT"
                ? STATUS_OPTIONS
                : STATUS_OPTIONS.filter((option) => option.value !== "MOVED_OUT")
            }
            value={form.status ?? null}
          />
          {resident.status === "MOVED_OUT" ? null : (
            <Text variant="caption">{"Leaving? Use Check out below."}</Text>
          )}
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={<Button label="Set this fee" loading={busy} onPress={() => saveFee(false)} />}
        onClose={() => setPanel(null)}
        open={panel === "fee"}
        title="Monthly fee"
      >
        <View className="gap-3 pb-2">
          <Text variant="caption">{"Overrides the fee schedule for this person."}</Text>

          <Input
            hint="Zero is allowed and means a deliberate free stay — it is not the same as having no override."
            keyboardType="number-pad"
            label="Fee (NPR)"
            onChangeText={(monthlyFee) => setForm((prev) => ({ ...prev, monthlyFee }))}
            value={form.monthlyFee ?? ""}
          />

          <Input
            hint="Kept on the audit entry."
            label="Why"
            onChangeText={(reason) => setForm((prev) => ({ ...prev, reason }))}
            placeholder="Staff discount, agreed with the owner"
            value={form.reason ?? ""}
          />

          <Button
            label="Put them back on the fee schedule"
            loading={busy}
            onPress={() => saveFee(true)}
            variant="outline"
          />
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={
          issued ? (
            <Button label="Done" onPress={() => setPanel(null)} />
          ) : (
            <Button label="Issue a code" loading={busy} onPress={() => void issueCode()} />
          )
        }
        onClose={() => setPanel(null)}
        open={panel === "activation"}
        title="Activation code"
      >
        <View className="gap-3 pb-2">
          {issued ? (
            <>
              <Card className="items-center gap-2">
                <Text variant="caption">Read this out or write it down</Text>
                <Text className="text-2xl font-semibold tracking-[4px]">
                  {issued.activation.code ?? "—"}
                </Text>
                {issued.activation.expiresAt ? (
                  <Text variant="caption">
                    {`Valid until ${dates.dateTime(issued.activation.expiresAt)}`}
                  </Text>
                ) : null}
              </Card>

              <Text variant="caption">{"Shown once. A new one cancels this."}</Text>

              <Badge
                label={
                  issued.delivery.sent
                    ? "Emailed to the resident"
                    : `Not emailed${issued.delivery.reason ? ` (${issued.delivery.reason})` : ""}`
                }
                tone={issued.delivery.sent ? "success" : "warning"}
              />
            </>
          ) : (
            <>
              <Text variant="caption">
                {resident.userId
                  ? "This person already has an account. A new code lets them set it up again on a different phone, and cancels any code still outstanding."
                  : "The code is how they sign in for the first time. Issuing a new one cancels any that is still outstanding."}
              </Text>

              <View className="flex-row items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
                <View className="flex-1">
                  <Text variant="label">Email it to them</Text>
                  <Text variant="caption">
                    {resident.email
                      ? resident.email
                      : "No email on file — you will have to read it out."}
                  </Text>
                </View>
                <Toggle
                  accessibilityLabel="Email the activation code"
                  disabled={!resident.email}
                  onChange={(sendEmail) => setFlags((prev) => ({ ...prev, sendEmail }))}
                  value={flags.sendEmail ?? false}
                />
              </View>
            </>
          )}
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={
          <Button
            label="Save the checklist"
            loading={busy}
            onPress={() =>
              void run(
                () =>
                  saveMoveInChecklist(id, {
                    bedCondition: form.bedCondition?.trim() || undefined,
                    depositAmount: toNumber(form.depositAmount ?? "0"),
                    documentsCollected: (form.documentsCollected ?? "")
                      .split(",")
                      .map((entry) => entry.trim())
                      .filter(Boolean),
                    itemsProvided: (form.itemsProvided ?? "")
                      .split(",")
                      .map((entry) => entry.trim())
                      .filter(Boolean),
                    roomPhotoAssetIds: [],
                    rulesAccepted: flags.rulesAccepted ?? false,
                  }),
                "Check-in recorded",
              )
            }
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "moveIn"}
        title="Check-in checklist"
      >
        <View className="gap-3 pb-2">
          <Input
            keyboardType="number-pad"
            label="Deposit taken (NPR)"
            onChangeText={(depositAmount) => setForm((prev) => ({ ...prev, depositAmount }))}
            value={form.depositAmount ?? ""}
          />
          <Input
            hint="Comma separated."
            label="Documents collected"
            onChangeText={(documentsCollected) =>
              setForm((prev) => ({ ...prev, documentsCollected }))
            }
            placeholder="Citizenship copy, college ID"
            value={form.documentsCollected ?? ""}
          />
          <Input
            hint="Comma separated. What goes back out with them when they leave."
            label="Items provided"
            onChangeText={(itemsProvided) => setForm((prev) => ({ ...prev, itemsProvided }))}
            placeholder="Mattress, pillow, key, cupboard key"
            value={form.itemsProvided ?? ""}
          />
          <Input
            label="Room condition"
            multiline
            onChangeText={(roomCondition) => setForm((prev) => ({ ...prev, roomCondition }))}
            style={{ height: 72 }}
            value={form.roomCondition ?? ""}
          />
          <Input
            label="Bed condition"
            multiline
            onChangeText={(bedCondition) => setForm((prev) => ({ ...prev, bedCondition }))}
            style={{ height: 72 }}
            value={form.bedCondition ?? ""}
          />
          <View className="flex-row items-center justify-between gap-3">
            <Text className="flex-1" variant="label">
              House rules read and accepted
            </Text>
            <Toggle
              accessibilityLabel="Rules accepted"
              onChange={(rulesAccepted) => setFlags((prev) => ({ ...prev, rulesAccepted }))}
              value={flags.rulesAccepted ?? false}
            />
          </View>
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet onClose={() => setPanel(null)} open={panel === "room"} tall title="Floor & room">
        {layout.data ? (
          <View className="gap-3 pb-2">
            <Text variant="caption">{"Any room with a free bed."}</Text>
            <RoomPicker
              onChange={(room) => {
                // Field review B8: shut and show the new room now; only a refusal rereads.
                setPanel(null);
                data.setData((current) =>
                  current && { ...current, resident: { ...current.resident, floor: room.floor, roomId: room.id, roomNumber: room.number, roomType: room.roomType } },
                );
                setResidentRoom(id, room.id).then(
                  () => {
                    toastSuccess(`Moved to Room ${room.number}`);
                    void layout.refresh();
                  },
                  (error: unknown) => {
                    toastError("That did not work", readApiError(error));
                    void data.refresh();
                  },
                );
              }}
              rooms={layout.data.rooms}
              showType
              value={resident.roomId ?? null}
            />
          </View>
        ) : null}
      </Sheet>

      <DaysAwaySheet
        name={resident.firstName}
        onChanged={() => void refresh()}
        onClose={() => setPanel(null)}
        open={panel === "away"}
        residentId={id}
      />

      <MoveOutSheet
        checklist={moveOut}
        onClose={() => setPanel(null)}
        onDone={() => void refresh()}
        open={panel === "moveOut"}
        owed={data.data?.owed ?? null}
        resident={resident}
      />

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={
          <Button
            label="Add guardian"
            loading={busy}
            onPress={() =>
              void run(
                () =>
                  addResidentGuardian(id, {
                    firstName: form.firstName?.trim() ?? "",
                    isPrimary: flags.isPrimary ?? false,
                    lastName: form.lastName?.trim() ?? "",
                    phone: form.phone?.trim() ?? "",
                    relation: form.relation?.trim() ?? "",
                  }),
                "Guardian added",
              )
            }
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "guardian"}
        title="Add a guardian"
      >
        <View className="gap-3 pb-2">
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Input
                autoCapitalize="words"
                label="First name"
                onChangeText={(firstName) => setForm((prev) => ({ ...prev, firstName }))}
                value={form.firstName ?? ""}
              />
            </View>
            <View className="flex-1">
              <Input
                autoCapitalize="words"
                label="Last name"
                onChangeText={(lastName) => setForm((prev) => ({ ...prev, lastName }))}
                value={form.lastName ?? ""}
              />
            </View>
          </View>
          <Input
            keyboardType="phone-pad"
            label="Phone"
            onChangeText={(phone) => setForm((prev) => ({ ...prev, phone }))}
            value={form.phone ?? ""}
          />
          <Input
            label="Relation"
            onChangeText={(relation) => setForm((prev) => ({ ...prev, relation }))}
            placeholder="Father, mother, uncle"
            value={form.relation ?? ""}
          />
          <View className="flex-row items-center justify-between gap-3">
            <Text className="flex-1" variant="label">
              Primary guardian
            </Text>
            <Toggle
              accessibilityLabel="Primary guardian"
              onChange={(isPrimary) => setFlags((prev) => ({ ...prev, isPrimary }))}
              value={flags.isPrimary ?? false}
            />
          </View>
        </View>
      </Sheet>

      {/* ------------------------------------------------------------------ */}
      <Sheet
        footer={
          <Button
            label="Add contact"
            loading={busy}
            onPress={() =>
              void run(
                () =>
                  addEmergencyContact(id, {
                    isPrimary: flags.isPrimary ?? false,
                    name: form.name?.trim() ?? "",
                    phone: form.phone?.trim() ?? "",
                    relation: form.relation?.trim() ?? "",
                  }),
                "Contact added",
              )
            }
          />
        }
        onClose={() => setPanel(null)}
        open={panel === "contact"}
        title="Add an emergency contact"
      >
        <View className="gap-3 pb-2">
          <Input
            autoCapitalize="words"
            label="Name"
            onChangeText={(name) => setForm((prev) => ({ ...prev, name }))}
            value={form.name ?? ""}
          />
          <Input
            keyboardType="phone-pad"
            label="Phone"
            onChangeText={(phone) => setForm((prev) => ({ ...prev, phone }))}
            value={form.phone ?? ""}
          />
          <Input
            label="Relation"
            onChangeText={(relation) => setForm((prev) => ({ ...prev, relation }))}
            value={form.relation ?? ""}
          />
          <View className="flex-row items-center justify-between gap-3">
            <Text className="flex-1" variant="label">
              Call first
            </Text>
            <Toggle
              accessibilityLabel="Call this contact first"
              onChange={(isPrimary) => setFlags((prev) => ({ ...prev, isPrimary }))}
              value={flags.isPrimary ?? false}
            />
          </View>
        </View>
      </Sheet>
    </Screen>
  );
}

/**
 * A resident who has not added their citizenship or ID yet: the warden takes a
 * photo of it here, and it is saved to their file the moment it uploads.
 */
function StaffIdUpload({ onSaved, residentId }: { onSaved: () => Promise<unknown> | void; residentId: string }) {
  const [scan, setScan] = useState<ApplicantPhoto | null>(null);

  async function save(document: ApplicantPhoto | null) {
    setScan(document);

    const ready = photoPayload(document);

    if (!ready) return;

    try {
      await addResidentDocuments(residentId, [{ ...ready, kind: "APPLICANT_ID" }]);
      toastSuccess("ID saved to their profile");
      await onSaved();
    } catch (error) {
      setScan(null);
      toastError("Could not save the ID", readApiError(error, "Try again."));
    }
  }

  return (
    <View className="gap-3">
      <Text variant="muted">No ID from them yet. Take a photo of their citizenship or national ID card.</Text>
      <ApplicantDocumentsPicker
        guardianRequired={false}
        kinds={["APPLICANT_ID"]}
        onChange={(_, document) => void save(document)}
        value={scan ? { APPLICANT_ID: scan } : {}}
      />
    </View>
  );
}
