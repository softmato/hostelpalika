import { bedsForRoomType, bedsLabel, bedsOfType, ROOM_TYPE_OPTIONS, roomTypeLabel, UNIT_TYPE_OPTIONS } from "@hostel/constants/room-types";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, View } from "react-native";

import { BedFields, type Beds, bedsToSave, guessBeds } from "@/components/manage/bed-fields";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/layout";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { EmptyCard } from "@/components/ui/states";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import { type ManagedHostel, type RoomConfiguration, updateManagedHostel } from "@/lib/admin-manage-api";
import { getShortStaySettings, saveShortStaySettings, type ShortStaySettings } from "@/lib/admin-bookings-api";
import { adminQuery } from "@/lib/admin-queries";
import { readApiError } from "@/lib/api-contract";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Room types: how many rooms of each type exist, beds per room, vacant beds.
 * Rent is on Finance → Room rates and photos on Hostel & Room Photos. A whole
 * unit (studio, BHK) is one place a room, and its rate a night lives in the
 * short-stay rates, which price a per-day stay at the desk too.
 *
 * `PATCH /hostel-admin/profile` REPLACES `roomConfigurations` (and deletes ROOM
 * photos of any type no longer present), so every save sends the whole array.
 */
type Draft = Beds & { dailyRate: string; rooms: string; roomType: string; vacantBeds: string };

const BLANK: Draft = { bedName: "", beds: "1", dailyRate: "", rooms: "1", roomType: "", unit: false, vacantBeds: "" };

const toNumber = (value: string) => {
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
};

export function RoomTypesSection({ onChanged }: { onChanged?: () => void }) {
  const { colors } = useAppTheme();
  const query = adminQuery.managedHostel();
  const hostel = useResource<ManagedHostel>(query.load, { cacheKey: query.key, topics: query.topics });
  const { setData } = hostel;

  /** `null` closed, `""` adding, otherwise the type being edited. */
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [saving, setSaving] = useState(false);
  // Adding: every type the owner taps, saved together. Nothing is pre-picked.
  const [picked, setPicked] = useState<string[]>([]);
  // What the owner changed about a picked type's beds; the rest is our guess.
  const [pickedBeds, setPickedBeds] = useState<Record<string, Partial<Beds>>>({});
  // Types being saved: the sheet closes at once and these show as skeleton rows.
  const [pending, setPending] = useState<string[]>([]);

  const configurations = useMemo(() => hostel.data?.roomConfigurations ?? [], [hostel.data]);
  // Null for a login that cannot read them: the rate-a-night field just does not show.
  const [shortStays, setShortStays] = useState<ShortStaySettings | null>(null);
  useEffect(() => {
    getShortStaySettings().then(setShortStays, () => setShortStays(null));
  }, []);
  const dailyRateOf = (roomType: string) => shortStays?.rooms.find((room) => room.roomType === roomType)?.dailyRate ?? null;

  /** Sets one type's rate a night; the rest of the short-stay settings stay as they are. */
  const saveDailyRate = useCallback(
    async (roomType: string, dailyRate: number | null) => {
      if (!shortStays) return true;
      try {
        setShortStays(
          await saveShortStaySettings({
            enabled: shortStays.enabled,
            minNights: shortStays.minNights,
            rates: [
              ...shortStays.rooms
                .filter((room) => room.roomType !== roomType && room.dailyRate)
                .map((room) => ({ dailyRate: room.dailyRate as number, roomType: room.roomType })),
              ...(dailyRate ? [{ dailyRate, roomType }] : []),
            ],
          }),
        );
        return true;
      } catch (error) {
        toastError("Rate a night not saved", readApiError(error, "The rate a night did not save."));
        return false;
      }
    },
    [shortStays],
  );
  const photos = hostel.data?.photos;

  const save = useCallback(
    async (next: RoomConfiguration[], message: string) => {
      setSaving(true);
      try {
        const saved = await updateManagedHostel({ roomConfigurations: next });
        setData(() => saved);
        toastSuccess(message);
        onChanged?.();
        return true;
      } catch (error) {
        toastError("Could not save", readApiError(error, "The room types did not save."));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [onChanged, setData],
  );

  /** Adds every picked type (+ the typed one) at once; rooms are set per type after. */
  const addPicked = useCallback(async () => {
    const other = draft.roomType.trim();
    const names = [...picked, ...(other && !picked.some((item) => item.toLowerCase() === other.toLowerCase()) ? [other] : [])];
    if (!names.length) return toastError("Pick a room type", "Tap every type your hostel has.");

    const clash = names.find((name) => configurations.some((config) => config.roomType.toLowerCase() === name.toLowerCase()));
    if (clash) return toastError("Already listed", `Edit “${roomTypeLabel(clash)}” instead of adding it twice.`);

    const next = [
      ...configurations,
      ...names.map((roomType) => {
        const beds = { ...guessBeds(roomType), ...pickedBeds[picked.includes(roomType) ? roomType : ""] };
        return { ...bedsToSave(beds), mealInclusion: "Included", rooms: 0, roomType, vacantBeds: 0 } as RoomConfiguration;
      }),
    ];

    setEditing(null);
    setPending(names);
    await save(next, names.length === 1 ? `Added ${roomTypeLabel(names[0])}.` : `Added ${names.length} room types.`);
    // Saved or not (save toasts the failure), the list is the truth again.
    setPending([]);
  }, [configurations, draft.roomType, picked, pickedBeds, save]);

  const submit = useCallback(async () => {
    const roomType = draft.roomType.trim();
    if (!roomType) return toastError("Name the room type", "For example, “Three Sharing”.");

    const rooms = toNumber(draft.rooms);
    const beds = bedsToSave(draft);
    const capacity = rooms * beds.bedsPerRoom;
    const was = configurations.find((config) => config.roomType === editing);
    // Left as it was while the rooms or beds changed: beds already taken stay taken, the rest are free.
    const untouched = was && draft.vacantBeds === String(was.vacantBeds ?? 0);
    const vacantBeds = untouched
      ? Math.max(0, capacity - Math.max(0, (was.rooms ?? 0) * bedsOfType(was) - (was.vacantBeds ?? 0)))
      : draft.vacantBeds.trim() ? toNumber(draft.vacantBeds) : capacity;

    if (vacantBeds > capacity) {
      return toastError("More vacant than exist", `${roomTypeLabel(roomType)} has ${capacity} bed(s), so it cannot have ${vacantBeds} free.`);
    }

    const isNew = editing === "";
    if (isNew && configurations.some((config) => config.roomType === roomType)) {
      return toastError("Already listed", `Edit “${roomTypeLabel(roomType)}” instead of adding it twice.`);
    }

    // Editing spreads the existing row first, so its rent and meals are kept.
    const row = { ...beds, rooms, roomType, vacantBeds };
    const dailyRate = draft.dailyRate.trim() ? toNumber(draft.dailyRate) || null : null;
    if (shortStays && dailyRate !== dailyRateOf(roomType) && !(await saveDailyRate(roomType, dailyRate))) return;
    const next = isNew
      ? [...configurations, { ...row, mealInclusion: "Included" } as RoomConfiguration]
      : configurations.map((config) => (config.roomType === editing ? { ...config, ...row } : config));

    if (await save(next, isNew ? `Added ${roomTypeLabel(roomType)}.` : `Updated ${roomTypeLabel(roomType)}.`)) {
      setEditing(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dailyRateOf reads shortStays, listed
  }, [configurations, draft, editing, save, saveDailyRate, shortStays]);

  const remove = (roomType: string) => {
    const attached = photos?.filter((photo) => photo.kind === "ROOM" && photo.roomType === roomType).length ?? 0;

    Alert.alert(
      `Remove ${roomTypeLabel(roomType)}?`,
      attached > 0
        ? `Its ${attached} photo(s) go with it, and the public listing stops offering this room type.`
        : "The public listing stops offering this room type.",
      [
        { style: "cancel", text: "Keep it" },
        {
          onPress: () => {
            void save(configurations.filter((config) => config.roomType !== roomType), `Removed ${roomTypeLabel(roomType)}.`).then((ok) => {
              if (ok) setEditing(null);
            });
          },
          style: "destructive",
          text: "Remove",
        },
      ],
    );
  };

  if (!hostel.data) return null;

  return (
    <View>
      <SectionHeader
        action={
          <Button
            icon="add"
            label="Add"
            onPress={() => {
              setDraft(BLANK);
              setPicked([]);
              setPickedBeds({});
              setEditing("");
            }}
            size="sm"
            variant="outline"
          />
        }
        title="Room types"
      />

      {configurations.length === 0 && pending.length === 0 ? (
        <EmptyCard description="Add one and the public listing can start showing vacancies." title="No room types yet" />
      ) : (
        <Card className="gap-0" padding="px-4 py-0">
          {configurations.map((config, index) => (
            <View key={config.roomType}>
              {index > 0 ? <RowDivider inset /> : null}
              <ListRow
                icon="bed"
                iconBgColor={config.vacantBeds > 0 ? colors.primary : colors.mutedForeground}
                onPress={() => {
                  setDraft({
                    bedName: config.bedName ?? "",
                    // A unit's stored count is its one place, so turning it off starts from the name.
                    beds: String(config.unit ? bedsForRoomType(config.roomType) : bedsOfType(config)),
                    dailyRate: dailyRateOf(config.roomType) ? String(dailyRateOf(config.roomType)) : "",
                    rooms: String(config.rooms ?? 0),
                    roomType: config.roomType,
                    unit: Boolean(config.unit),
                    vacantBeds: String(config.vacantBeds ?? 0),
                  });
                  setEditing(config.roomType);
                }}
                subtitle={[
                  config.unit
                    ? `${config.rooms ?? 0} whole unit(s)${config.bedName ? ` · ${config.bedName}` : ""} · ${config.vacantBeds ?? 0} free`
                    : `${config.rooms ?? 0} room(s) · ${bedsLabel(config)} each · ${config.vacantBeds ?? 0} free`,
                  dailyRateOf(config.roomType) ? `NPR ${dailyRateOf(config.roomType)?.toLocaleString("en-NP")} a night` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                title={roomTypeLabel(config.roomType)}
              />
            </View>
          ))}
          {pending.map((name) => (
            <View key={`pending-${name}`}>
              {configurations.length > 0 || pending[0] !== name ? <RowDivider inset /> : null}
              <View className="flex-row items-center gap-3 py-3">
                <Skeleton height={40} radius={12} className="w-10" />
                <View className="flex-1 gap-1.5">
                  <Text variant="label">{roomTypeLabel(name)}</Text>
                  <Skeleton height={12} className="w-32" />
                </View>
              </View>
            </View>
          ))}
        </Card>
      )}

      <Sheet
        footer={
          <Button
            label={
              editing !== ""
                ? "Save changes"
                : picked.length + (draft.roomType.trim() ? 1 : 0) > 1
                  ? `Add ${picked.length + (draft.roomType.trim() ? 1 : 0)} room types`
                  : "Add room type"
            }
            loading={saving}
            onPress={() => void (editing === "" ? addPicked() : submit())}
          />
        }
        onClose={() => setEditing(null)}
        open={editing !== null}
        title={editing === "" ? "Add room types" : `Edit ${roomTypeLabel(editing ?? "")}`}
      >
        <View className="gap-3 pb-2">
          {editing === "" ? (
            <>
              <View className="flex-row flex-wrap gap-2">
                {[...ROOM_TYPE_OPTIONS, ...UNIT_TYPE_OPTIONS].filter((type) => !configurations.some((config) => config.roomType === type)).map((type) => (
                  <Chip
                    key={type}
                    label={roomTypeLabel(type)}
                    onPress={() =>
                      setPicked((current) => (current.includes(type) ? current.filter((item) => item !== type) : [...current, type]))
                    }
                    tone={picked.includes(type) ? "brand" : "neutral"}
                  />
                ))}
              </View>
              <Input
                autoCapitalize="words"
                hint="Tap every type you have, or name your own."
                label="Your own room type"
                onChangeText={(roomType) => setDraft((prev) => ({ ...prev, roomType }))}
                placeholder="Wow Suites - 1 AC Apartment"
                value={draft.roomType}
              />
              {/* "" holds the typed type's beds, so they survive while its name is being typed. */}
              {[...picked, ...(draft.roomType.trim() ? [""] : [])].map((key) => {
                const roomType = key || draft.roomType.trim();
                return (
                  <View className="gap-2" key={key || "own"}>
                    <Text variant="label">{roomTypeLabel(roomType)}</Text>
                    <BedFields
                      onChange={(patch) => setPickedBeds((current) => ({ ...current, [key]: { ...current[key], ...patch } }))}
                      unitChoice={!key}
                      value={{ ...guessBeds(roomType), ...pickedBeds[key] }}
                    />
                  </View>
                );
              })}
            </>
          ) : null}

          {editing === "" ? null : (
          <>
          <BedFields onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))} unitChoice value={draft} />
          <Input keyboardType="number-pad" label={draft.unit ? "Units" : "Rooms"} onChangeText={(rooms) => setDraft((prev) => ({ ...prev, rooms }))} value={draft.rooms} />

          {shortStays ? (
            <Input
              hint="For residents added as a per-day stay. Online short stays use it too. Blank = monthly only."
              keyboardType="number-pad"
              label="Rate a night (NPR)"
              onChangeText={(dailyRate) => setDraft((prev) => ({ ...prev, dailyRate: dailyRate.replace(/\D/g, "") }))}
              value={draft.dailyRate}
            />
          ) : null}

          <Input
            hint={`Out of ${toNumber(draft.rooms) * bedsToSave(draft).bedsPerRoom} place(s). Leave blank on a new type to start fully vacant.`}
            keyboardType="number-pad"
            label={draft.unit ? "Vacant units" : "Vacant beds"}
            onChangeText={(vacantBeds) => setDraft((prev) => ({ ...prev, vacantBeds }))}
            value={draft.vacantBeds}
          />
          </>
          )}

          {editing ? <Button label="Remove this room type" onPress={() => remove(editing)} variant="outline" /> : null}
        </View>
      </Sheet>
    </View>
  );
}
