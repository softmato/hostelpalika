import { useFocusEffect } from "expo-router";
import { View } from "react-native";

import { type Submitted, SubmittedRow, useSubmitted } from "@/components/manage/submitted";
import { AppBar } from "@/components/ui/app-bar";
import { Card, SectionHeader } from "@/components/ui/card";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { formatTime } from "@/lib/format";

/**
 * Just submitted: everyone who filled the hostel's one form, new or already
 * living here, grouped by day, heading outside the cards. A row opens Check,
 * where staff decide the room and money and add them.
 */
export default function SubmittedScreen() {
  const dates = useDates();
  const submitted = useSubmitted();
  const header = <AppBar accent centerTitle showBack subtitle="Filled through your QR" title="Just submitted" />;

  // Back from Check: the one just added has left the list.
  useFocusEffect(submitted.refresh);

  if (submitted.loading && submitted.items.length === 0) {
    return (
      <Screen header={header}>
        <SkeletonRows rows={4} />
      </Screen>
    );
  }

  if (submitted.error && submitted.items.length === 0) {
    return (
      <Screen header={header}>
        <ErrorState message={submitted.error} onRetry={submitted.reload} />
      </Screen>
    );
  }

  const days = new Map<string, Submitted[]>();

  for (const item of submitted.items) {
    const day = dates.date(item.at);

    days.set(day, [...(days.get(day) ?? []), item]);
  }

  return (
    <Screen header={header} onRefresh={submitted.refresh} refreshing={false} scroll>
      {days.size === 0 ? (
        <Card>
          <EmptyState
            compact
            description="Share your QR. Whoever fills the form shows up here."
            title="Nobody waiting"
          />
        </Card>
      ) : (
        <View className="gap-5 pt-1">
          {[...days].map(([day, list]) => (
            <View className="gap-2" key={day}>
              <SectionHeader title={day} />
              {list.map((item) => (
                <SubmittedRow item={item} key={`${item.kind}-${item.id}`} time={formatTime(item.at)} />
              ))}
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}
