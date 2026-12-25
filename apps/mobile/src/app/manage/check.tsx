import { bsDaysInMonth, bsMonthName, fromBs, toBs, type BsDate } from "@hostel/calendar/bs";
import { roomTypeLabel } from "@hostel/constants/room-types";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { RoomPicker } from "@/components/manage/room-picker";
import { AppBar } from "@/components/ui/app-bar";
import { PersonAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { Screen } from "@/components/ui/screen";
import { Select } from "@/components/ui/select";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useResource } from "@/hooks/use-resource";
import {
  addEmergencyContact,
  addFormAsExisting,
  addResidentGuardian,
  createResident,
  getIntakeQuote,
  type IntakeQuote,
  type ManagedHostel,
} from "@/lib/admin-manage-api";
import { adminQuery } from "@/lib/admin-queries";
import { type AdmissionForm, declineAdmissionForm, getAdmissionForm } from "@/lib/admission-form-api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { addJoinRequest, type JoinRequests, sendBackJoinRequest } from "@/lib/join-api";
import { detailsContacts } from "@/lib/resident-details";
import { type RoomLayout, roomsQuery } from "@/lib/rooms-api";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * `/manage/check?kind=form|request&id=…` — one submission from Just submitted,
 * checked by staff. The person's form never sets money: here staff choose new
 * or already living here, the room, rent, deposit and admission fee, and see the
 * first bill before adding (owner, 2026-12-16). The web's `submitted-panel.tsx`
 * is the same screen.
 */
export default function CheckScreen() {
  const { id = "", kind = "form" } = useLocalSearchParams<{ id: string; kind: "form" | "request" }>();
  const isForm = kind === "form";
  const form = useResource<AdmissionForm | null>(
    useCallback(() => (isForm ? getAdmissionForm(id) : Promise.resolve(null)), [id, isForm]),
    { cacheKey: `admission-form-full:${kind}:${id}` },
  );
  const requestsQuery = adminQuery.joinRequests();
  const requests = useResource<JoinRequests>(requestsQuery.load, { cacheKey: requestsQuery.key, topics: requestsQuery.topics });
  const hostelQuery = adminQuery.managedHostel();
  const hostel = useResource<ManagedHostel>(hostelQuery.load, { cacheKey: hostelQuery.key, topics: hostelQuery.topics });
  const layoutQuery = roomsQuery.layout();
  const layout = useResource<RoomLayout>(layoutQuery.load, { cacheKey: layoutQuery.key, topics: layoutQuery.topics });
  const request = isForm ? null : (requests.data?.requests.find((entry) => entry.id === id) ?? null);
  const header = <AppBar centerTitle showBack title="Check" />;

  if ((isForm ? form.loading : requests.loading) || hostel.loading) {
    return (
      <Screen header={header} scroll>
        <View className="gap-4 pt-1">
          <SkeletonCard rows={2} />
          <SkeletonCard rows={4} />
        </View>
      </Screen>
    );
  }

  const person = isForm ? form.data : request;

  if (!person || !hostel.data) {
    return (
      <Screen header={header}>
        <ErrorState message={form.error ?? requests.error ?? hostel.error ?? "This one is no longer waiting."} onRetry={form.reload} />
      </Screen>
    );
  }

  return (
    <CheckForm
      form={isForm ? (form.data ?? null) : null}
      header={header}
      hostel={hostel.data}
      layout={layout.data ?? null}
      request={request}
    />
  );
}

type Request = JoinRequests["requests"][number];

const isoDay = (bs: BsDate) => fromBs(bs).toISOString().slice(0, 10);
const rupees = (text: string) => (text.trim() === "" ? undefined : Math.max(0, Math.round(Number(text) || 0)));

function CheckForm({
  form,
  header,
  hostel,
  layout,
  request,
}: {
  form: AdmissionForm | null;
  header: React.ReactElement;
  hostel: ManagedHostel;
  layout: RoomLayout | null;
  request: Request | null;
}) {
  const today = toBs(new Date());
  const name = form ? `${form.firstName} ${form.lastName}`.trim() : (request?.fullName ?? "");
  const [existing, setExisting] = useState(Boolean(request) || Boolean(form?.livesHere));
  const [roomType, setRoomType] = useState(request?.roomType ?? "");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [rent, setRent] = useState("");
  const [reason, setReason] = useState("");
  const [day, setDay] = useState<BsDate>(today);
  const [deposit, setDeposit] = useState(request ? String(request.depositPaid) : "");
  const [billDeposit, setBillDeposit] = useState(!existing);
  const [admission, setAdmission] = useState(existing ? "0" : "");
  const [fetched, setQuote] = useState<IntakeQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendBack, setSendBack] = useState("");

  const rooms = useMemo(
    () => (layout?.tracking ? layout.rooms.filter((room) => room.roomType === roomType && !room.usedAs) : []),
    [layout, roomType],
  );
  const room = rooms.find((entry) => entry.id === roomId) ?? null;

  // The first bill, from the server, a moment after the last change.
  useEffect(() => {
    if (!roomType) return;
    let live = true;
    const timer = setTimeout(() => {
      getIntakeQuote({
        admissionFee: rupees(admission),
        depositAmount: rupees(deposit),
        monthlyFee: rupees(rent),
        roomType,
        ...(existing ? { paidThrough: isoDay(day) } : { moveInDate: isoDay(day) }),
      })
        .then((next) => {
          if (!live) return;
          setQuote(next);
          // Fill what the rate card already knows; staff can still edit it.
          const known = next.standard;
          if (!known) return;
          if (known.monthlyRent != null) setRent((value) => value || String(known.monthlyRent));
          setDeposit((value) => value || String(known.depositAmount));
          if (!existing) setAdmission((value) => value || String(known.admissionFee));
        })
        .catch((error: unknown) => live && toastError("Bill not worked out", readApiError(error)));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [admission, day, deposit, existing, rent, roomType]);

  const quote = roomType && fetched?.roomType === roomType ? fetched : null;
  const lines: [string, number][] = quote
    ? existing
      ? [
          ...(quote.rentDue ?? []).map((month) => [`Rent · ${month.dayRange ?? month.label}`, month.amount] as [string, number]),
          ["Admission fee", quote.admissionFee],
          ...(billDeposit ? [["Security deposit", quote.depositAmount] as [string, number]] : []),
        ]
      : [
          ["Admission fee", quote.admissionPayable],
          ["Form fee", quote.formFee ?? 0],
          ...(billDeposit ? [["Security deposit", quote.depositAmount] as [string, number]] : []),
          ...(quote.firstMonth ? [[`Rent · ${quote.firstMonth.dayRange ?? "first month"}`, quote.firstMonth.amount] as [string, number]] : []),
        ]
    : [];
  const shown = lines.filter(([, value]) => value > 0);
  const total = shown.reduce((sum, [, value]) => sum + value, 0);
  const standard = quote?.standard;

  const switchExisting = (next: boolean) => {
    setExisting(next);
    // Someone already living here paid their deposit and admission before: recorded, not billed.
    setBillDeposit(!next);
    setAdmission(next ? "0" : standard ? String(standard.admissionFee) : "");
  };

  const changed = Boolean(
    standard &&
      ((rupees(rent) !== undefined && rupees(rent) !== standard.monthlyRent) ||
        (!existing && rupees(admission) !== undefined && rupees(admission) !== standard.admissionFee) ||
        (rupees(deposit) !== undefined && rupees(deposit) !== standard.depositAmount)),
  );

  async function add() {
    const problem =
      (roomType ? null : "Pick a room type.") ??
      (rooms.length && !room ? "Pick their room." : null) ??
      (quote ? null : "Wait for the bill.") ??
      (changed && reason.trim().length < 3 ? "Say why the amount is different." : null);
    if (problem || !quote) return toastError("Check", problem ?? "Wait for the bill.");

    const terms = existing
      ? {
          admissionFee: quote.admissionFee,
          billDeposit,
          feeReason: reason.trim() || undefined,
          paidThrough: isoDay(day),
          // Only a rent that differs from the rate card is an override (and needs a reason).
          rentOverride: rupees(rent) !== quote.standard?.monthlyRent ? rupees(rent) ?? null : null,
        }
      : null;

    setBusy(true);

    try {
      if (request && terms) {
        await addJoinRequest(request.id, room?.number, { ...terms, depositPaid: quote.depositAmount, roomType });
      } else if (form && terms) {
        await addFormAsExisting({
          ...terms,
          admissionFormId: form.id,
          depositPaid: quote.depositAmount,
          details: form.details ?? undefined,
          email: form.email,
          fullName: name,
          phone: form.phone,
          roomNumber: room?.number ?? "",
          roomType,
        });
      } else if (form) {
        const created = await createResident({
          admissionFee: changed ? rupees(admission) : undefined,
          admissionFormId: form.id,
          billDeposit,
          depositAmount: changed ? rupees(deposit) : undefined,
          details: form.details ?? undefined,
          email: form.email || undefined,
          feeReason: changed ? reason.trim() : undefined,
          firstName: form.firstName,
          lastName: form.lastName,
          monthlyFee: changed ? rupees(rent) : undefined,
          moveInDate: fromBs(day).toISOString(),
          phone: form.phone,
          residentType: form.residentType,
          roomId: room?.id,
          roomType,
        });
        // Their family and local guardian from the form, as the register screen writes them.
        const { emergencyContact, guardians } = form.details ? detailsContacts(form.details) : { emergencyContact: null, guardians: [] };
        await Promise.allSettled([
          ...guardians.map((guardian) => addResidentGuardian(created.resident.id, guardian)),
          ...(emergencyContact ? [addEmergencyContact(created.resident.id, emergencyContact)] : []),
        ]);
      }

      toastSuccess(`${name} added`, total ? `Billed ${total.toLocaleString("en-IN")}` : "Nothing billed");
      router.back();
    } catch (error) {
      toastError("Not added", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  function decline() {
    if (request && sendBack.trim().length < 3) return toastError("Send back", "Say what they need to fix.");

    openConfirm({
      confirmLabel: request ? "Send back" : "Decline",
      message: request ? sendBack.trim() : "Their form leaves the list. They can fill the form again.",
      onConfirm: async () => {
        try {
          if (request) await sendBackJoinRequest(request.id, sendBack.trim());
          else if (form) await declineAdmissionForm(form.id);
          router.back();
        } catch (error) {
          toastError("Not done", readApiError(error));
        }
      },
      destructive: true,
      title: `${request ? "Send back to" : "Decline"} ${name}?`,
    });
  }

  const roomTypes = hostel.roomConfigurations.filter((config) => config.vacantBeds > 0 || config.roomType === roomType);

  return (
    <Screen
      footer={
        <Button
          disabled={!quote}
          label={total ? `Add · bill ${total.toLocaleString("en-IN")}` : "Add · nothing billed"}
          loading={busy}
          onPress={() => void add()}
        />
      }
      header={header}
      scroll
    >
      <View className="gap-5 pt-1">
        <Card className="flex-row items-center gap-3">
          <PersonAvatar image={form?.photo ?? null} name={name} size="lg" />
          <View className="flex-1 gap-0.5">
            <Text variant="subtitle">{name}</Text>
            <Text variant="caption">{[form?.phone ?? request?.phone, form?.email ?? request?.email].filter(Boolean).join(" · ")}</Text>
            {form?.roomNote ? <Text variant="caption">{`Says room ${form.roomNote}`}</Text> : null}
          </View>
        </Card>

        <Card className="flex-row items-center gap-3">
          <View className="flex-1 gap-0.5">
            <Text variant="label">Already lives here</Text>
            <Text variant="caption">
              {request ? "Sent from the old join link" : existing ? "Deposit and admission were paid before" : "New resident"}
            </Text>
          </View>
          <Toggle accessibilityLabel="Already lives here" disabled={Boolean(request)} onChange={switchExisting} value={existing} />
        </Card>

        <View>
          <SectionHeader title="Room" />
          <Card className="gap-3">
            <Select
              label="Room type"
              onChange={(value) => {
                setRoomType(value);
                setRent("");
                setRoomId(null);
              }}
              options={roomTypes.map((config) => ({
                label: `${roomTypeLabel(config.roomType)} · ${config.vacantBeds} free`,
                value: config.roomType,
              }))}
              value={roomType || null}
            />
            {rooms.length ? <RoomPicker onChange={(picked) => setRoomId(picked.id)} plan={layout} roomType={roomType} rooms={rooms} value={roomId} /> : null}
          </Card>
        </View>

        <View>
          <SectionHeader title={existing ? "Rent paid up to" : "Moves in"} />
          <Card>
            <BsDayPicker onChange={setDay} value={day} />
            {existing ? (
              <Text className="mt-2" variant="caption">
                The rest of the month after this day is billed now, then rent every month on your bill day. Paid to the 15th → the 16th to month end is on the first bill below.
              </Text>
            ) : null}
          </Card>
        </View>

        <View>
          <SectionHeader subtitle="Empty follows the rate card" title="Money" />
          <Card className="gap-3">
            <Input keyboardType="number-pad" label="Rent / month" onChangeText={(value) => setRent(value.replace(/\D/g, ""))} placeholder={standard?.monthlyRent != null ? String(standard.monthlyRent) : "Rate card"} value={rent} />
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Input keyboardType="number-pad" label="Deposit" onChangeText={(value) => setDeposit(value.replace(/\D/g, ""))} placeholder={standard ? String(standard.depositAmount) : ""} value={deposit} />
              </View>
              <View className="flex-1">
                <Input keyboardType="number-pad" label="Admission fee" onChangeText={(value) => setAdmission(value.replace(/\D/g, ""))} placeholder={standard ? String(standard.admissionFee) : ""} value={admission} />
              </View>
            </View>
            <View className="flex-row items-center gap-3">
              <View className="flex-1">
                <Text variant="label">Put the deposit on the bill</Text>
                <Text variant="caption">{billDeposit ? "Billed now" : "Only recorded as collected"}</Text>
              </View>
              <Toggle accessibilityLabel="Put the deposit on the bill" onChange={setBillDeposit} value={billDeposit} />
            </View>
            {changed ? <Input label="Why is the amount different?" maxLength={120} onChangeText={setReason} placeholder="Relative, old rate" value={reason} /> : null}
          </Card>
        </View>

        <View>
          <SectionHeader title="First bill" />
          <Card className="gap-2">
            {!roomType ? (
              <Text variant="muted">Pick a room type.</Text>
            ) : !quote ? (
              <Text variant="muted">Working it out…</Text>
            ) : (
              <>
                {shown.map(([label, value]) => (
                  <View className="flex-row justify-between gap-3" key={label}>
                    <Text className="flex-1" variant="muted">{label}</Text>
                    <Money value={value} />
                  </View>
                ))}
                {!billDeposit && quote.depositAmount > 0 ? (
                  <View className="flex-row justify-between gap-3">
                    <Text className="flex-1" variant="caption">Deposit recorded, not billed</Text>
                    <Text variant="caption">{quote.depositAmount.toLocaleString("en-IN")}</Text>
                  </View>
                ) : null}
                <View className="flex-row justify-between gap-3 border-t border-border pt-2">
                  <Text className="flex-1" variant="subtitle">Total</Text>
                  <Money value={total} />
                </View>
              </>
            )}
          </Card>
        </View>

        <View className="gap-2">
          {request ? <Input label="To send back: what should they fix?" maxLength={300} onChangeText={setSendBack} value={sendBack} /> : null}
          <Button label={request ? "Send back" : "Decline"} onPress={decline} variant="ghost" />
        </View>
      </View>
    </Screen>
  );
}

/** Year, month and day of a Bikram Sambat date: the hostel thinks in BS months. */
function BsDayPicker({ onChange, value }: { onChange: (value: BsDate) => void; value: BsDate }) {
  const thisYear = toBs(new Date()).year;
  const days = bsDaysInMonth(value.year, value.month);

  return (
    <View className="flex-row gap-2">
      <View className="flex-1">
        <Select
          label="Year"
          onChange={(year) => onChange({ ...value, day: Math.min(value.day, bsDaysInMonth(Number(year), value.month)), year: Number(year) })}
          options={[thisYear - 1, thisYear].map((year) => ({ label: String(year), value: String(year) }))}
          value={String(value.year)}
        />
      </View>
      <View className="flex-[1.4]">
        <Select
          label="Month"
          onChange={(month) => onChange({ ...value, day: Math.min(value.day, bsDaysInMonth(value.year, Number(month))), month: Number(month) })}
          options={Array.from({ length: 12 }, (_, index) => ({ label: bsMonthName(index + 1), value: String(index + 1) }))}
          value={String(value.month)}
        />
      </View>
      <View className="flex-1">
        <Select
          label="Day"
          onChange={(day) => onChange({ ...value, day: Number(day) })}
          options={Array.from({ length: days }, (_, index) => ({ label: String(index + 1), value: String(index + 1) }))}
          value={String(Math.min(value.day, days))}
        />
      </View>
    </View>
  );
}
