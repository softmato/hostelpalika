import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { type PublicFile, uploadPublicFile } from "@/lib/public-uploads";
import { listOwnHostelApplications, type OwnHostelApplication, resubmitDocuments } from "@/lib/registration-api";
import { toastError, toastSuccess } from "@/lib/toast";

/** Home, for an owner our team asked for more papers: upload each and send them back (web `/register-hostel`). */
export function RequestedPapers() {
  const mine = useResource(listOwnHostelApplications, { cacheKey: "admin:own-applications" });
  const asked = mine.data?.find((row) => row.status === "NEEDS_MORE_INFO" && row.requestedDocuments.length > 0);

  return asked ? <Papers application={asked} key={asked.id} onSent={mine.refresh} /> : null;
}

function Papers({ application, onSent }: { application: OwnHostelApplication; onSent: () => void }) {
  const [files, setFiles] = useState<Record<number, PublicFile>>({});
  const [busy, setBusy] = useState<number | "send" | null>(null);

  async function pick(index: number, label: string) {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 });
    if (picked.canceled || !picked.assets[0]) return;
    setBusy(index);
    try {
      const file = await uploadPublicFile(picked.assets[0], { label });
      setFiles((current) => ({ ...current, [index]: file }));
    } catch (error) {
      toastError("Not uploaded", readApiError(error, error instanceof Error ? error.message : undefined));
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    setBusy("send");
    try {
      await resubmitDocuments(
        application.hostelId,
        application.requestedDocuments.flatMap(({ documentType }, index) => {
          const file = files[index];
          return file?.claimToken && file.fileAssetId ? [{ claimToken: file.claimToken, documentType, fileAssetId: file.fileAssetId }] : [];
        }),
      );
      toastSuccess("Papers sent", "We look at them and tell you.");
      onSent();
    } catch (error) {
      toastError("Not sent", readApiError(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View>
      <SectionHeader subtitle={application.infoRequestNote || undefined} title={`We need ${application.requestedDocuments.length === 1 ? "one more paper" : "more papers"}`} />
      <Card>
        {application.requestedDocuments.map((paper, index) => (
          <View key={`${paper.documentType}-${index}`}>
            {index > 0 ? <RowDivider /> : null}
            <ListRow
              icon={files[index] ? "checkmark-circle" : "document-text"}
              right={
                <Button
                  disabled={busy !== null && busy !== index}
                  label={files[index] ? "Change" : "Add"}
                  loading={busy === index}
                  onPress={() => void pick(index, paper.documentType)}
                  size="sm"
                  variant="outline"
                />
              }
              subtitle={paper.note || undefined}
              title={paper.documentType}
            />
          </View>
        ))}
        <View className="p-4">
          <Button disabled={!Object.keys(files).length || typeof busy === "number"} label="Send" loading={busy === "send"} onPress={() => void send()} />
        </View>
      </Card>
    </View>
  );
}
