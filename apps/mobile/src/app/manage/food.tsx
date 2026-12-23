import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useFoodWeek } from "@/components/manage/food-week";
import { FoodWeekEditor } from "@/components/manage/food-week-editor";
import { sampleWeekCells } from "@hostel/food/sample-week";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/layout";
import { Text } from "@/components/ui/text";
import { useResource } from "@/hooks/use-resource";
import { getManagedHostel, updateManagedHostel } from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { toastError, toastSuccess } from "@/lib/toast";
import { ListRow } from "@/components/ui/list-row";
import { Meter } from "@/components/ui/meter";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState, PermissionCard } from "@/components/ui/states";
import { prefetchAdminRoute } from "@/lib/admin-queries";

/**
 * Food — editing the week, which is the half the app did not have.
 *
 * `(admin)/today.tsx` renders `FoodRoutineWeek` read-only and says so: "editing
 * the week's menu (a grid)" was on its list of things that wanted a desk. The
 * grid was the web's *layout*, not the feature. On a phone the same data is a
 * day at a time — seven days × four meals is 28 cells nobody can fill in one
 * sitting anyway, and the person editing it is usually fixing one of them.
 *
 * ## One document, one save
 *
 * `PUT /hostel-admin/food/routine` replaces the whole routine. There is no
 * per-cell write, so this screen holds a **draft** and only touches the network
 * when Save is pressed — which also means an accidental tap on the wrong day
 * costs nothing. The footer appears only when the draft differs from what was
 * loaded, so the screen is not permanently wearing a Save button.
 *
 * ## "Special foods" is not a thing to store
 *
 * The portal has a Special Foods tab; it lists the meals that carry a note.
 * That is a *view*, not data — the note lives on the meal — and on a phone the
 * note is already on the meal card you are looking at. So there is no third tab
 * here, and nothing is missing.
 *
 * ## The kitchen is one row, not a section
 *
 * Deciding what is served and deciding who may say it is ready are the same
 * person's decisions, so a door to the cooks belongs here. It used to be the
 * whole control panel — a switch, a name field, a login, a password status —
 * and that stopped fitting when a hostel could have several cooks, invited as
 * well as issued, each removable. `manage/cook.tsx` owns that now; this screen
 * points at it.
 */

export default function ManageFoodScreen() {
  const week = useFoodWeek();
  const { cells, current, dirty, filled, food, save, saving, setDraft } = week;
  const cook = food.data?.cook ?? null;
  // Fills the draft only: nothing is saved until Save is pressed.
  const fillSample = () =>
    setDraft({
      ...current,
      meals: {
        ...current.meals,
        ...Object.fromEntries(
          Object.entries(sampleWeekCells()).map(([key, items]) => [key, { items, note: "" }]),
        ),
      },
    });

  if (food.loading) {
    return (
      <Screen header={<AppBar accent centerTitle showBack title="Food" />}>
        <View className="gap-4 pt-1">
          <SkeletonCard rows={3} />
          <SkeletonCard rows={3} />
        </View>
      </Screen>
    );
  }

  if (food.error) {
    return (
      <Screen header={<AppBar accent centerTitle showBack title="Food" />}>
        <ErrorState message={food.error} onRetry={food.reload} />
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        dirty ? (
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              label="Discard"
              onPress={() => setDraft(null)}
              variant="outline"
            />
            <Button
              className="flex-[2]"
              label="Save the week"
              loading={saving}
              onPress={() => void save()}
            />
          </View>
        ) : null
      }
      header={<AppBar accent centerTitle showBack title="Food" />}
      onRefresh={food.refresh}
      refreshing={food.refreshing}
      scroll
    >
      <View className="gap-5 pt-1">
        {food.data?.routine === null ? (
          <PermissionCard capability="food" feature="The weekly menu" />
        ) : (
          <>
            <Card>
              <Meter label={`${filled} of ${cells} meals set this week`} percent={Math.round((filled / cells) * 100)} />
            </Card>

            {filled === 0 ? <Button label="Start with a sample menu" onPress={fillSample} variant="outline" /> : null}

            <FoodWeekEditor week={week} />
          </>
        )}

        <ListingFood />

        <Card padding="px-4 py-1">
          {cook === null ? (
            <ListRow icon="flame" subtitle="No access" title="Cooks" />
          ) : (
            <ListRow
              icon="flame"
              iconBgColor="#FF3B30"
              onPress={() => router.push("/manage/cook")}
              onPressIn={() => prefetchAdminRoute("/manage/cook")}
              subtitle={
                cook.cookPortalEnabled
                  ? (cook.cookName ?? "Kitchen is open")
                  : "Nobody has the kitchen yet"
              }
              title="Cooks"
            />
          )}
        </Card>
      </View>
    </Screen>
  );
}

type ListingFoodValue = { hasNonVeg?: boolean; hasVeg?: boolean; mealsPerDay?: number; notes?: string };

/**
 * What the public listing says about food — meals a day, veg, non-veg — and a
 * listing-completeness check. The week above is the residents' menu; this is
 * what a student searching sees. The profile PATCH replaces `food` whole, so
 * every field is sent and the notes are kept. Same card as the web Food page.
 */
function ListingFood() {
  const hostel = useResource(getManagedHostel);
  const saved = hostel.data?.food as ListingFoodValue | undefined;
  const [draft, setDraft] = useState<ListingFoodValue | null>(null);
  const [saving, setSaving] = useState(false);
  const value = draft ?? saved ?? {};

  if (!hostel.data) return null;

  async function save() {
    setSaving(true);
    try {
      await updateManagedHostel({
        food: {
          hasNonVeg: Boolean(value.hasNonVeg),
          hasVeg: Boolean(value.hasVeg),
          mealsPerDay: value.mealsPerDay ?? 0,
          ...(saved?.notes ? { notes: saved.notes } : {}),
        },
      });
      setDraft(null);
      hostel.refresh();
      toastSuccess("Saved");
    } catch (error) {
      toastError(readApiError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View>
      <SectionHeader subtitle="Shown on your public listing" title="On your listing" />
      <Card padding="px-4 py-3">
        <View className="gap-3">
          <Text variant="caption">Meals a day</Text>
          <View className="flex-row flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((count) => (
              <Chip
                key={count}
                label={String(count)}
                onPress={() => setDraft({ ...value, mealsPerDay: count })}
                tone={value.mealsPerDay === count ? "brand" : "neutral"}
              />
            ))}
          </View>
          <View className="flex-row flex-wrap gap-2">
            {(["hasVeg", "hasNonVeg"] as const).map((key) => (
              <Chip
                icon={value[key] ? "checkmark" : undefined}
                key={key}
                label={key === "hasVeg" ? "Veg" : "Non-veg"}
                onPress={() => setDraft({ ...value, [key]: !value[key] })}
                tone={value[key] ? "brand" : "neutral"}
              />
            ))}
          </View>
          {draft ? <Button label="Save" loading={saving} onPress={() => void save()} /> : null}
        </View>
      </Card>
    </View>
  );
}
