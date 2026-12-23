import { useManagedHostel } from "@/components/kyc/use-managed-hostel";
import { roomTypeLabel } from "@hostel/constants/room-types";
import { useCallback } from "react";
import { View } from "react-native";
import { useKycText } from "@/components/kyc/kyc-lang";
import { useKycDraft } from "@/components/manage/kyc-draft";
import { Glyph } from "@/components/ui/glyph";
import { BUILDING_SHOTS, PHOTO_LIMITS, PhotoStrip, targetKey, useHostelPhotoActions } from "@/components/manage/hostel-photos";
import { StepSection } from "@/components/step-flow";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { photosNeeded } from "@hostel/constants/kyc-ne";

export function PhotosStep({ min, onSaved }: { min: number; onSaved: () => Promise<void> | void }) {
  const { colors } = useAppTheme();
  const t = useKycText();
  const hostel = useManagedHostel();
  const { refresh } = hostel;
  const reread = useCallback(async () => {
    await Promise.all([refresh(), onSaved()]);
  }, [onSaved, refresh]);
  const { addPhotos, removePhoto, uploadingFor } = useHostelPhotoActions({
    hostelName: hostel.data?.name,
    refresh: reread,
  });

  useKycDraft({ dirty: false, busy: Boolean(uploadingFor), save: async () => true });

  if (hostel.loading) {
    return <SkeletonCard rows={3} />;
  }

  if (hostel.error || !hostel.data) {
    return <ErrorState message={hostel.error ?? "Could not load your photos."} onRetry={hostel.reload} />;
  }

  const photos = hostel.data.photos;
  const have = photos.filter((photo) => photo.url).length;
  const rooms = hostel.data.roomConfigurations;

  return (
    <View className="gap-4">
      {/* The one number that matters: three photos, of anything. */}
      <View accessibilityLabel={`${Math.min(have, min)} of ${min} photos added`} accessible className="flex-row items-center gap-3">
        <View className="flex-row gap-1.5">
          {Array.from({ length: min }, (_, at) => (
            <Glyph color={at < have ? colors.primary : colors.mutedForeground} key={at} name={at < have ? "checkmark-circle" : "image"} size={26} variant={at < have ? "solid" : "line"} />
          ))}
        </View>
        <Text className="flex-1" variant="subtitle">{t(have >= min ? "Photos are enough" : photosNeeded(have, min))}</Text>
      </View>

      {BUILDING_SHOTS.map((shot) => {
        const shots = photos.filter((photo) => photo.kind === shot.kind);

        return (
          <StepSection caption={shot.kind === "EXTERIOR" ? "Listing cover" : undefined} key={shot.kind} title={t(shot.name)}>
            <PhotoStrip
              large
              disabled={Boolean(uploadingFor)}
              busy={uploadingFor === targetKey({ kind: shot.kind })}
              limit={PHOTO_LIMITS[shot.kind]}
              name={`${shot.name} of ${hostel.data?.name ?? "the hostel"}`}
              onAdd={(source) => void addPhotos({ kind: shot.kind }, shots.length, source)}
              onRemove={removePhoto}
              photos={shots}
            />
          </StepSection>
        );
      })}

      {rooms.length ? (
        <StepSection title={t("Rooms")}>
          {rooms.map((config) => {
            const shots = photos.filter((photo) => photo.kind === "ROOM" && photo.roomType === config.roomType);
            const target = { kind: "ROOM", roomType: config.roomType } as const;

            return (
              <View className="gap-2" key={config.roomType}>
                <Text variant="label">{roomTypeLabel(config.roomType)}</Text>
                <PhotoStrip
                  large
                  disabled={Boolean(uploadingFor)}
                  busy={uploadingFor === targetKey(target)}
                  limit={PHOTO_LIMITS.ROOM}
                  name={roomTypeLabel(config.roomType)}
                  onAdd={(source) => void addPhotos(target, shots.length, source)}
                  onRemove={removePhoto}
                  photos={shots}
                />
              </View>
            );
          })}
        </StepSection>
      ) : null}
    </View>
  );
}
