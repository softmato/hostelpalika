import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { readApiError } from "@/lib/api-contract";
import { cancelPendingChange, type PendingChange } from "@/lib/platform-owner-api";
import { toastError, toastSuccess } from "@/lib/toast";

/** A money setting is saved only from the link in the owner's email; until then this says so. */
export function PendingChangeNote({ change, onCancelled }: { change: PendingChange | null | undefined; onCancelled: () => void }) {
  const dates = useDates();

  if (!change) return null;

  return (
    <View className="gap-3 rounded-2xl bg-warning-soft p-4">
      <Text variant="label">{`Waiting for the link sent to ${change.sentTo}`}</Text>
      <Text variant="caption">{`Open it before ${dates.dateTime(change.expiresAt)}, or nothing changes.`}</Text>
      <Button
        label="Cancel change"
        onPress={() =>
          void cancelPendingChange(change.id)
            .then(() => {
              toastSuccess("Change cancelled");
              onCancelled();
            })
            .catch((error) => toastError("Not cancelled", readApiError(error)))
        }
        size="sm"
        variant="outline"
      />
    </View>
  );
}
