import { roomTypeLabel } from "@hostel/constants/room-types";
import {
  addBsMonths,
  bsPeriodBounds,
  currentBsPeriod,
  formatBsDate,
  formatBsPeriod,
} from "@hostel/calendar/bs";
import { router } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, Switch, View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/layout";
import { ListRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import { createFeeSchedule, type FeeScheduleData, type RentBillChange, updateOneOffFees } from "@/lib/admin-manage-api";
import { adminQuery } from "@/lib/admin-queries";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Set the rates — the form that used to be a bottom sheet on the Finance screen.
 *
 * ## Rates are never edited, and that is why this screen exists
 *
 * There is no PUT. Saving opens a **new** schedule and closes the current one
 * the day before the new rates start, so an invoice issued last March can still
 * be explained rather than merely trusted. The old card stays readable under
 * *Past schedules*.
 *
 * The overview screen used to print that paragraph next to the numbers. It now
 * lives here, next to the date field it actually governs — one sentence under
 * "Effective from" instead of a rule an owner has to read before they can find
 * out what a single bed costs.
 *
 * ## A blank bed type is not free, it is unpriced
 *
 * Leaving a field empty does not charge nothing — it prices nobody, and every
 * resident on that bed type **fails** the next billing run instead of being
 * charged a fallback. That is deliberate (it is the defect this design removed:
 * a misconfigured resident billed a number no human chose), so the hint says so
 * where the fields are rather than after the failure.
 *
 * ## Deleting not-started rates is not here
 *
 * It used to be a ghost button at the foot of this form, so dropping next
 * month's rates meant opening the screen for making new ones. It is now on the
 * not-started card itself in `finance/room-rates`.
 */

/** Matching is case- and punctuation-insensitive, as it is on the server. */
function roomTypeKey(value: string | null | undefined) {
  return (value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export default function ManageRatesScreen() {
  /*
   * The glyphs below are drawn in `mutedForeground`, not in the brand.
   *
   * A field marker is an aid to scanning a column of near-identical boxes — a
   * rent, a fee, a discount and a deposit all read as "a number in NPR" until
   * something distinguishes them. Painting them green would make four pieces of
   * decoration the loudest thing on the screen and compete with the one control
   * that is actually the accent, which is the footer's Save.
   */
  const { colors } = useAppTheme();
  const [saving, setSaving] = useState(false);
  /**
   * Months from now the rates start, in Bikram Sambat — billing runs on BS
   * months, so a Gregorian 1st landed mid-month and the server snapped it back
   * into the month already being billed. Next month by default; the first card
   * a hostel ever sets may also start this month.
   */
  const [monthOffset, setMonthOffset] = useState(1);
  /** "Change from today": rents start this month for bills not raised yet (owner, 2026-11-16). */
  const [fromToday, setFromToday] = useState(false);
  /** With "from today": put the new rent on bills already raised, and on paid ones too. */
  const [updateBills, setUpdateBills] = useState(false);
  const [includePaid, setIncludePaid] = useState(false);
  /** What the save did to each bill, shown before leaving the screen. */
  const [billChanges, setBillChanges] = useState<RentBillChange[] | null>(null);
  const [ratesDraft, setRatesDraft] = useState<Record<string, string> | null>(null);
  const [formDraft, setFormDraft] = useState<Record<string, string> | null>(null);

  // The same key `finance/history` reads: one rate card, two views of it.
  const query = adminQuery.feeSchedules();
  const schedules = useResource<FeeScheduleData>(query.load, {
    cacheKey: query.key,
    topics: query.topics,
  });

  const open = useMemo(
    () =>
      (schedules.data?.schedules ?? []).find(
        (schedule: { effectiveTo: string | null }) => schedule.effectiveTo === null,
      ) ?? null,
    [schedules.data],
  );

  /*
   * The keys of a rate card: the hostel's own room types.
   *
   * Not `BED_TYPES`. A bed type is a five-value enum derived from free text and
   * it cannot name a room called "Shared", so pricing by bed type left the
   * public listing as a second, separately typed store of the same number — and
   * a hostel ended up advertising 18,000 while its card said 180,000. One box
   * per room the hostel actually rents is what makes one price possible.
   */
  const roomTypes = useMemo(() => schedules.data?.roomTypes ?? [], [schedules.data]);


  /*
   * Seeded from the open card, and the draft wins the moment anything is typed.
   *
   * Not `useState(seed)` plus an effect that re-seeds when the read lands: the
   * silent refocus revalidate in `useResource` would fire that effect again and
   * rewrite a half-typed number under the user's thumb, with the keyboard still
   * up. A null draft simply means "nothing typed yet", so a later response can
   * change what is displayed only while that is still true.
   */
  const ratesOf = useCallback((card: typeof open) => {
    const next: Record<string, string> = {};

    for (const option of roomTypes) {
      /*
       * A card saved before rates were keyed by room type carries only a bed
       * type, and an owner opening this screen still has to see the rate they
       * set. The server derives `bedType` from the room type on every write, so
       * an un-migrated rate is the one that has a bed type and no room type.
       */
      const rate =
        card?.rates.find(
          (entry) => roomTypeKey(entry.roomType) === roomTypeKey(option.roomType),
        ) ??
        card?.rates.find(
          (entry) =>
            !entry.roomType &&
            roomTypeKey(entry.bedType) === roomTypeKey(option.roomType),
        );

      next[option.roomType] = rate ? String(rate.monthlyAmount) : "";
    }

    return next;
  }, [roomTypes]);

  const seededRates = useMemo(() => ratesOf(open), [open, ratesOf]);
  /** The other cards whose rents can be copied into the boxes. */
  const others = (schedules.data?.schedules ?? []).filter((card) => card !== open);

  const seededForm = useMemo(
    () => ({
      admissionFee: open?.admissionFee ? String(open.admissionFee) : "",
      formFee: open?.formFee ? String(open.formFee) : "",
      depositAmount: open?.depositAmount ? String(open.depositAmount) : "",
      referralAdmissionDiscount: open?.referralAdmissionDiscount
        ? String(open.referralAdmissionDiscount)
        : "",
    }),
    [open],
  );

  const rates = ratesDraft ?? seededRates;
  const form = formDraft ?? seededForm;

  const editRates = useCallback(
    (patch: Record<string, string>) =>
      setRatesDraft((prev) => ({ ...(prev ?? seededRates), ...patch })),
    [seededRates],
  );

  const editForm = useCallback(
    (patch: Record<string, string>) =>
      setFormDraft((prev) => ({ ...(prev ?? seededForm), ...patch })),
    [seededForm],
  );

  /*
   * Two kinds of change, saved two ways (owner, 2026-11-16). Joining charges
   * (admission, form, deposit, referral) change right away. Rents start on a
   * month, next month by default, or "from today" for bills not raised yet.
   * Saving sends only what changed, so a fee-only edit makes no new rate card.
   */
  const submit = useCallback(async () => {
    const amount = (raw: string | undefined) => (raw?.trim() ? Number(raw) : 0);
    const changed = (draft: Record<string, string> | null, seed: Record<string, string>) =>
      draft !== null &&
      Object.keys({ ...seed, ...draft }).some((key) => (draft[key] ?? "").trim() !== (seed[key] ?? "").trim());
    // From today moves a booked card's start, even with no rent retyped.
    const rentsChanged = !open || (fromToday && open.standing === "upcoming") || changed(ratesDraft, seededRates);
    const feesChanged = changed(formDraft, seededForm);

    if (!rentsChanged && !feesChanged) {
      toastError("Nothing changed", "Change a rent or a fee first.");
      return;
    }

    const priced = roomTypes.flatMap((option) => {
      const raw = rates[option.roomType]?.trim();

      if (!raw) {
        return [];
      }

      const monthlyAmount = Number(raw);

      return Number.isInteger(monthlyAmount) && monthlyAmount >= 0
        ? [{ monthlyAmount, roomType: option.roomType }]
        : [];
    });

    if (rentsChanged && priced.length === 0) {
      toastError("Price at least one room type", "Otherwise nobody can be billed.");
      return;
    }

    setSaving(true);
    let bills: RentBillChange[] = [];

    try {
      if (open && feesChanged) {
        await updateOneOffFees({
          admissionFee: amount(form.admissionFee),
          depositAmount: amount(form.depositAmount),
          formFee: amount(form.formFee),
          referralAdmissionDiscount: amount(form.referralAdmissionDiscount),
        });
      }

      if (rentsChanged) {
        bills = await createFeeSchedule({
          admissionFee: form.admissionFee?.trim() ? Number(form.admissionFee) : undefined,
          depositAmount: form.depositAmount?.trim() ? Number(form.depositAmount) : undefined,
          effectiveFrom: bsPeriodBounds(addBsMonths(currentBsPeriod(), fromToday ? 0 : monthOffset)).start.toISOString(),
          formFee: form.formFee?.trim() ? Number(form.formFee) : undefined,
          rates: priced,
          referralAdmissionDiscount: form.referralAdmissionDiscount?.trim()
            ? Number(form.referralAdmissionDiscount)
            : undefined,
          ...(open && fromToday ? { includePaid, startsToday: true, updateBills } : {}),
        });
      }

      toastSuccess(
        "Rates saved",
        rentsChanged
          ? fromToday || !open
            ? "New rents apply from today."
            : `New rents start ${formatBsPeriod(addBsMonths(currentBsPeriod(), monthOffset))}.`
          : "New joining fees apply right away.",
      );

      if (bills.length) {
        setBillChanges(bills);
      } else {
        router.back();
      }
    } catch (error) {
      toastError("Could not save", readApiError(error));
    } finally {
      setSaving(false);
    }
  }, [form, formDraft, fromToday, includePaid, monthOffset, open, rates, ratesDraft, roomTypes, seededForm, seededRates, updateBills]);

  if (schedules.loading) {
    return (
      <Screen header={<AppBar accent centerTitle showBack title="Rates" />}>
        <View className="gap-4 pt-1">
          <SkeletonCard rows={3} />
          <SkeletonCard rows={3} />
        </View>
      </Screen>
    );
  }

  if (schedules.error) {
    return (
      <Screen header={<AppBar accent centerTitle showBack title="Rates" />}>
        <ErrorState message={schedules.error} onRetry={schedules.reload} />
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <Button
          label="Save rates"
          loading={saving}
          onPress={() => void submit()}
        />
      }
      header={
        <AppBar
          accent
          centerTitle
          showBack
          subtitle={
            open ? `Current rates since ${formatBsDate(new Date(open.effectiveFrom))}` : undefined
          }
          title={open ? "New rates" : "Set the rates"}
        />
      }
      scroll
    >
      <View className="gap-5 pt-1">
        <View>
          <SectionHeader subtitle="Per month, per room type" title="Rent" />
          <Card className="gap-3">
            {others.length ? (
              <View className="gap-2">
                <Text variant="caption">Copy rents from</Text>
                <View className="flex-row flex-wrap gap-2">
                  {others.map((card) => (
                    <Chip
                      icon="calendar"
                      key={card.effectiveFrom}
                      label={
                        card.standing === "upcoming"
                          ? `Booked, ${formatBsDate(new Date(card.effectiveFrom))}`
                          : card.standing === "current"
                            ? "Running now"
                            : `From ${formatBsDate(new Date(card.effectiveFrom))}`
                      }
                      onPress={() => setRatesDraft(ratesOf(card))}
                    />
                  ))}
                </View>
              </View>
            ) : null}
            {roomTypes.length === 0 ? (
              <Text variant="caption">
                Add room types on the hostel profile first.
              </Text>
            ) : null}
            {roomTypes.map((option) => (
              <Input
                /*
                 * What the public page says today, under the box. Nothing used to
                 * put these two numbers on one screen, which is how 18,000 on a
                 * listing and 180,000 on a card went unnoticed. After saving they
                 * are the same number by construction.
                 */
                hint={
                  option.monthlyRent > 0
                    ? `Listed at ${formatMoney(option.monthlyRent)}`
                    : "No listed price yet"
                }
                key={option.roomType}
                keyboardType="number-pad"
                label={roomTypeLabel(option.roomType)}
                /*
                 * The same glyph for every room type, deliberately. A door for
                 * "Single" and a bunk for "Six Sharing" would be a second,
                 * silent statement about how many people share a room — derived
                 * from free text the hostel typed, wrong the first time a hostel
                 * calls a room "Deluxe", and contradicting the label right
                 * beside it. The mark says "this box is a rent"; the label says
                 * which room.
                 */
                leading={<Glyph name="bed" color={colors.mutedForeground} size={18} />}
                onChangeText={(value) => editRates({ [option.roomType]: value })}
                placeholder="NPR"
                value={rates[option.roomType] ?? ""}
              />
            ))}
            <Text variant="caption">{"Blank = not charged. Shown publicly."}</Text>
          </Card>
        </View>

        <View>
          <SectionHeader subtitle="Only the rents wait for a month" title="Rent starts from" />
          <Card className="gap-2">
            {fromToday ? (
              <View className="items-center gap-1 py-1">
                <Text className="text-lg font-bold text-foreground">From today</Text>
                <Text className="text-center" variant="caption">
                  {updateBills
                    ? "A price cut reaches every bill; money already paid becomes credit."
                    : "Bills already raised stay the same. Everyone pays the new rent from next month."}
                </Text>
                <View className="self-stretch">
                  <ListRow
                    right={
                      <Switch
                        onValueChange={setUpdateBills}
                        thumbColor={updateBills ? colors.primary : undefined}
                        trackColor={{ true: colors.brandSoft }}
                        value={updateBills}
                      />
                    }
                    subtitle="A rise skips bills with money on them"
                    title="Also update this month's bills"
                  />
                  {updateBills ? (
                    <ListRow
                      right={
                        <Switch
                          onValueChange={setIncludePaid}
                          thumbColor={includePaid ? colors.primary : undefined}
                          trackColor={{ true: colors.brandSoft }}
                          value={includePaid}
                        />
                      }
                      subtitle="They owe the difference of a rise"
                      title="Also charge who already paid"
                    />
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  className="py-2 active:opacity-60"
                  onPress={() => setFromToday(false)}
                >
                  <Text className="font-semibold text-primary" variant={null}>
                    Pick a month instead
                  </Text>
                </Pressable>
              </View>
            ) : (
            <>
            <View className="flex-row items-center justify-between">
              <Pressable
                accessibilityLabel="A month earlier"
                accessibilityRole="button"
                className={`h-10 w-10 items-center justify-center rounded-full border border-border active:opacity-70 ${
                  monthOffset <= (open ? 1 : 0) ? "opacity-30" : ""
                }`}
                disabled={monthOffset <= (open ? 1 : 0)}
                onPress={() => setMonthOffset((value) => value - 1)}
              >
                <Glyph color={colors.foreground} name="chevron-back" size={18} />
              </Pressable>
              <View className="items-center">
                <Text className="text-lg font-bold text-foreground">
                  {formatBsPeriod(addBsMonths(currentBsPeriod(), monthOffset))}
                </Text>
                <Text variant="caption">
                  {monthOffset === 0
                    ? "This month"
                    : monthOffset === 1
                      ? "Next month"
                      : `In ${monthOffset} months`}
                </Text>
              </View>
              <Pressable
                accessibilityLabel="A month later"
                accessibilityRole="button"
                className="h-10 w-10 items-center justify-center rounded-full border border-border active:opacity-70"
                onPress={() => setMonthOffset((value) => value + 1)}
              >
                <Glyph color={colors.foreground} name="chevron-forward" size={18} />
              </Pressable>
            </View>
            <Text className="text-center" variant="caption">{"Starts on the 1st."}</Text>
            {open ? (
              <Pressable
                accessibilityRole="button"
                className="items-center py-2 active:opacity-60"
                onPress={() =>
                  openConfirm({
                    confirmLabel: "Change from today",
                    message: `Anyone billed from today, like a new resident, pays the new rent now. Bills already raised this month keep their amount unless you choose to update them.${open.standing === "upcoming" ? ` The rates booked for ${formatBsDate(new Date(open.effectiveFrom))} are replaced by these.` : ""}`,
                    onConfirm: () => setFromToday(true),
                    title: "Change rents from today?",
                  })
                }
              >
                <Text className="font-semibold text-primary" variant={null}>
                  Change from today
                </Text>
              </Pressable>
            ) : null}
            </>
            )}
          </Card>
        </View>
        <View>
          <SectionHeader subtitle="Charged once, on arrival · changes right away" title="Joining fees" />
          <Card className="gap-3">
            <Input
              keyboardType="number-pad"
              label="Admission fee"
              leading={<Glyph name="door" color={colors.mutedForeground} size={18} />}
              onChangeText={(admissionFee) => editForm({ admissionFee })}
              placeholder="NPR"
              value={form.admissionFee ?? ""}
            />
<Input
              keyboardType="number-pad"
              label="Form fee"
              leading={<Glyph name="door" color={colors.mutedForeground} size={18} />}
              onChangeText={(formFee) => editForm({ formFee })}
              placeholder="NPR"
              value={form.formFee ?? ""}
            />
            <Input
              hint="Off the admission fee for someone a resident referred."
              keyboardType="number-pad"
              label="Referral discount"
              leading={<Glyph name="people" color={colors.mutedForeground} size={18} />}
              onChangeText={(referralAdmissionDiscount) => editForm({ referralAdmissionDiscount })}
              placeholder="NPR"
              value={form.referralAdmissionDiscount ?? ""}
            />
            <Input
              keyboardType="number-pad"
              label="Deposit"
              leading={<Glyph name="shield-checkmark" color={colors.mutedForeground} size={18} />}
              onChangeText={(depositAmount) => editForm({ depositAmount })}
              placeholder="NPR"
              value={form.depositAmount ?? ""}
            />
          </Card>
        </View>

      </View>
      <Sheet
        onClose={() => {
          setBillChanges(null);
          router.back();
        }}
        open={billChanges !== null}
        title="Bills after the change"
      >
        {(billChanges ?? []).map((row) => (
          <ListRow
            key={`${row.residentId}:${row.period}`}
            subtitle={[
              row.kept ? `Stays ${formatMoney(row.before)}` : `${formatMoney(row.before)} → ${formatMoney(row.after)}`,
              row.credit ? `${formatMoney(row.credit)} credit` : row.due ? `${formatMoney(row.due)} due` : "Paid",
            ].join(" · ")}
            title={row.name}
          />
        ))}
      </Sheet>
    </Screen>
  );
}
