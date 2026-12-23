import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useAppSelector } from "@/hooks/redux";
import { formatTime } from "@/lib/format";
import { leaveSupport } from "@/lib/support-session";

/** On a hostel's Home and More while a superadmin is inside: whose portal, until when, and the way out. */
export function SupportStrip() {
  const session = useAppSelector((state) => state.auth.account?.supportSession);
  const [busy, setBusy] = useState(false);
  const expiresAt = session?.expiresAt;

  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(() => void leaveSupport(), Math.max(0, new Date(expiresAt).getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  if (!session) return null;

  return (
    <View className="flex-row items-center gap-3 rounded-2xl bg-warning-soft px-4 py-3">
      <View className="flex-1">
        <Text numberOfLines={1} variant="label">{`Support · ${session.hostelName}`}</Text>
        <Text variant="caption">{`Until ${formatTime(session.expiresAt)}. Every change is logged.`}</Text>
      </View>
      <Button
        label="End"
        loading={busy}
        onPress={() => {
          setBusy(true);
          void leaveSupport().finally(() => setBusy(false));
        }}
        size="sm"
        variant="outline"
      />
    </View>
  );
}
