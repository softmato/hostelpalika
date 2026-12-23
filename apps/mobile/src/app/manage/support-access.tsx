import { useMemo, useState } from "react";
import { View } from "react-native";

import { PLATFORM_NAME } from "@hostel/brand/brand";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Card, SectionHeader } from "@/components/ui/card";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonCard } from "@/components/ui/skeleton";
import { EmptyCard, ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { listSupportSessions, type SupportSession } from "@/lib/support-access-api";

const changesText = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`;

/** The times the platform's support opened this hostel's portal; a row opens what was changed. Read only. */
export default function SupportAccessScreen() {
  const dates = useDates();
  const sessions = useResource(listSupportSessions, { cacheKey: "admin:support-access" });
  /** Kept while the sheet closes, so its body does not blank on the way down. */
  const [shown, setShown] = useState<SupportSession | null>(null);
  const [open, setOpen] = useState(false);

  const groups = useMemo(() => {
    const byYear = new Map<string, SupportSession[]>();

    for (const row of sessions.data ?? []) {
      const year = dates.year(row.createdAt);

      byYear.set(year, [...(byYear.get(year) ?? []), row]);
    }

    return [...byYear.entries()];
  }, [dates, sessions.data]);

  return (
    <Screen
      header={<AppBar accent centerTitle showBack title="Support access" />}
      onRefresh={sessions.refresh}
      refreshing={sessions.refreshing}
      scroll
    >
      <View className="gap-5 pt-1">
        {sessions.loading ? (
          <SkeletonCard rows={4} />
        ) : sessions.error ? (
          <ErrorState message={sessions.error} onRetry={sessions.reload} />
        ) : groups.length === 0 ? (
          <EmptyCard icon="shield-checkmark" title={`${PLATFORM_NAME} support has not opened your portal`} />
        ) : (
          groups.map(([year, rows]) => (
            <View key={year}>
              <SectionHeader title={year} />
              <Card padding="px-4 py-1">
                {rows.map((session, index) => (
                  <View key={session.id}>
                    {index > 0 ? <RowDivider inset /> : null}
                    <ListRow
                      icon="shield-checkmark"
                      onPress={() => {
                        setShown(session);
                        setOpen(true);
                      }}
                      right={
                        session.isActive ? (
                          <Badge label="Open now" tone="success" />
                        ) : (
                          <Badge label={changesText(session.changes)} tone="neutral" />
                        )
                      }
                      subtitle={dates.dateTime(session.createdAt)}
                      title={session.adminName}
                    />
                  </View>
                ))}
              </Card>
            </View>
          ))
        )}
      </View>

      <Sheet onClose={() => setOpen(false)} open={open} title={shown ? changesText(shown.changes) : undefined}>
        {shown ? (
          <View className="gap-3 pb-2">
            <View>
              <Text variant="muted">Opened {dates.dateTime(shown.createdAt)}</Text>
              <Text variant="muted">
                {shown.isActive ? "Open now" : `Closed ${dates.dateTime(shown.endedAt ?? shown.expiresAt)}`}
              </Text>
            </View>
            {shown.log.length === 0 ? (
              <Text variant="muted">Nothing was changed.</Text>
            ) : (
              <View>
                {shown.log.map((entry, index) => (
                  <View key={entry.id}>
                    {index > 0 ? <RowDivider /> : null}
                    <ListRow subtitle={dates.dateTime(entry.at)} title={entry.area} value={entry.action} />
                  </View>
                ))}
              </View>
            )}
            {shown.log.length > 0 && shown.changes > shown.log.length ? (
              <Text variant="caption">Only the latest {shown.log.length} are listed.</Text>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
