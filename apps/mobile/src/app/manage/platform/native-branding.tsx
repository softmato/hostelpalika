import { nativePackageLabel } from "@hostel/plans/native-brand";
import { router } from "expo-router";
import { View } from "react-native";

import { NativeGuideButton } from "@/components/native-guide";
import { NativeRequests } from "@/components/native-requests";
import { Quiet, Rows, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { listNativeClients, NATIVE_STATES } from "@/lib/native-branding-api";

/** The hostels that run under their own name, address and app. Superadmin only on the server. */
export default function NativeClientsScreen() {
  const dates = useDates();
  const list = useResource(listNativeClients, { cacheKey: "platform:native-brands:2" });
  const clients = list.data?.brands ?? [];

  return (
    <Screen header={<AppBar actions={<NativeGuideButton />} showBack title="Native Branding" />} onRefresh={list.refresh} refreshing={list.refreshing} scroll>
      <View className="gap-5">
        <NativeRequests onChanged={list.refresh} rows={list.data?.requests ?? []} started={clients.map((client) => client.hostel.id)} />
        {list.loading ? (
          <SkeletonRows rows={4} />
        ) : list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : !clients.length ? (
          <Quiet>No hostel has its own app yet.</Quiet>
        ) : (
          <Rows>
            {clients.map((client) => (
              <TintRow
                icon="globe"
                key={client.hostel.id}
                onPress={() => router.push({ params: { hostelId: client.hostel.id }, pathname: "/manage/platform/native-brand/[hostelId]" })}
                right={<Badge label={NATIVE_STATES[client.state].label} tone={NATIVE_STATES[client.state].tone} />}
                subtitle={[
                  nativePackageLabel(client.parts),
                  client.host,
                  client.end ? `until ${dates.date(client.end)}` : null,
                  client.release?.behind ? `app ${client.release.behind} behind` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                title={client.brand.name || client.hostel.name}
              />
            ))}
          </Rows>
        )}
      </View>
    </Screen>
  );
}
