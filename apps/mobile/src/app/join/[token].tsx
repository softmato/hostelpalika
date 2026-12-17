import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/hooks/use-resource";
import { getJoinPage, type JoinPage } from "@/lib/join-api";

/**
 * `/join/{token}` — an old join-link QR. There is one form now (owner,
 * 2026-12-16): this opens the hostel's form with "I already live in this
 * hostel" switched on, since the join link was made for people living there.
 * The web page `apps/web/src/app/(public)/join/[token]` does the same.
 */
export default function JoinLinkScreen() {
  const { token = "" } = useLocalSearchParams<{ token: string }>();
  const page = useResource<JoinPage>(useCallback(() => getJoinPage(token), [token]), { cacheKey: `join:${token}` });
  const formToken = page.data?.formToken;

  useEffect(() => {
    if (formToken) router.replace({ params: { existing: "1", token: formToken }, pathname: "/join/apply/[token]" });
  }, [formToken]);

  return (
    <Screen header={<AppBar showBack title="Admission form" />}>
      {page.error ? (
        <ErrorState message={`${page.error} Ask the hostel for their QR.`} onRetry={page.reload} />
      ) : (
        <View className="gap-4 pt-1">
          <SkeletonCard rows={2} />
          <SkeletonCard rows={4} />
        </View>
      )}
    </Screen>
  );
}
