import {
  HISTORY_FILE_FIELDS,
  historyFieldLabel,
  historyValue,
  historyWho,
  type ResidentHistoryEntry,
} from "@hostel/constants/resident-history";
import { View } from "react-native";

import { Card, SectionHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/layout";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { adminQuery } from "@/lib/admin-queries";
import { openAssetViewer } from "@/lib/asset-viewer";

/** Every change to what the hostel holds on this person, old value kept. Day heading outside the card. */
export function ResidentHistory({ residentId }: { residentId: string }) {
  const dates = useDates();
  const query = adminQuery.residentHistory(residentId);
  const data = useResource<ResidentHistoryEntry[]>(query.load, { cacheKey: query.key, topics: query.topics });
  const entries = data.data ?? [];

  const days: { day: string; items: ResidentHistoryEntry[] }[] = [];
  for (const entry of entries) {
    const day = dates.date(entry.at);
    const last = days[days.length - 1];
    if (last?.day === day) last.items.push(entry);
    else days.push({ day, items: [entry] });
  }

  return (
    <View>
      <SectionHeader subtitle="Old values stay here, even if they change their ID card" title="Changes" />
      {data.loading && !data.data ? <SkeletonRows /> : null}
      {!data.loading && entries.length === 0 ? (
        <Card>
          <Text variant="muted">No changes since they joined.</Text>
        </Card>
      ) : null}
      <View className="gap-3">
        {days.map(({ day, items }) => (
          <View className="gap-1.5" key={day}>
            <Text variant="caption">{day}</Text>
            {items.map((entry) => (
              <Card className="gap-2" key={entry.id}>
                <Text variant="label">{historyWho(entry)}</Text>
                {entry.changes.map((change) => (
                  <View className="gap-0.5" key={change.field}>
                    <Text variant="caption">{historyFieldLabel(change.field)}</Text>
                    {HISTORY_FILE_FIELDS.has(change.field) ? (
                      <View className="flex-row gap-2">
                        {[change.from, change.to].map((assetId, i) =>
                          typeof assetId === "string" && assetId ? (
                            <Chip
                              icon="eye"
                              key={i}
                              label={i === 0 ? "Old" : "New"}
                              onPress={() => openAssetViewer([{ assetId, title: historyFieldLabel(change.field) }])}
                              tone="brand"
                            />
                          ) : null,
                        )}
                      </View>
                    ) : (
                      <Text>{`${historyValue(change.from)} → ${historyValue(change.to)}`}</Text>
                    )}
                  </View>
                ))}
              </Card>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}
