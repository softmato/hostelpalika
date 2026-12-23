import { useState } from "react";
import { View } from "react-native";

import { DownloadSheet } from "@/components/manage/download-sheet";
import { Figures, Quiet, Rows, Section, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { loadNothing, usePlatformOwner } from "@/hooks/use-platform-owner";
import { useResource } from "@/hooks/use-resource";
import { downloadToDevice } from "@/lib/documents";
import { getBackupStatus, getPlatformReport, getQuestionCallNumbers, platformReportUrl, QUESTIONCALL_CSV_URL } from "@/lib/platform-owner-api";
import { labelOf } from "@/lib/shape";

/**
 * Reports — the platform's plain numbers, each export, how QuestionCall is
 * doing, and whether last night's backup is there (web `platform-reports-page`,
 * the QuestionCall panel and the backup card).
 */

const EXPORTS = [
  { icon: "cash", id: "payments", label: "Payments" },
  { icon: "chatbox-alert", id: "complaints", label: "Complaints" },
  { icon: "hostel", id: "hostels", label: "Hostels" },
  { icon: "people", id: "residents", label: "Residents" },
] as const;

export default function PlatformReportsScreen() {
  const dates = useDates();
  // A moderator reads reports; the server lets only a superadmin export them.
  const owner = usePlatformOwner();
  const report = useResource(getPlatformReport, { cacheKey: "platform:reports" });
  const questionCall = useResource(getQuestionCallNumbers, { cacheKey: "platform:questioncall" });
  const backup = useResource(owner ? getBackupStatus : loadNothing, { cacheKey: "platform:backup-status" });
  const [picked, setPicked] = useState<(typeof EXPORTS)[number] | null>(null);
  const [busy, setBusy] = useState(false);
  const figures = Object.entries(report.data ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number");
  const calls = questionCall.data;
  const status = backup.data;

  async function download(url: string, fileName: string, label: string, format: "csv" | "pdf") {
    setBusy(true);
    await downloadToDevice({ extension: format, fileName, label, mimeType: format === "pdf" ? "application/pdf" : "text/csv", url }).finally(() => setBusy(false));
    setPicked(null);
  }

  return (
    <Screen
      header={<AppBar showBack title="Reports" />}
      onRefresh={() => {
        report.refresh();
        questionCall.refresh();
        if (owner) backup.refresh();
      }}
      refreshing={report.refreshing}
      scroll
    >
      {report.loading ? (
        <SkeletonRows rows={8} />
      ) : report.error ? (
        <ErrorState message={report.error} onRetry={report.reload} />
      ) : (
        <View className="gap-6 pt-2">
          <Section title="Numbers">
            <View>
              {figures.map(([key, value]) => (
                <FactRow key={key} label={labelOf(key)} value={value.toLocaleString("en-IN")} />
              ))}
            </View>
          </Section>

          {owner ? (
            <Section title="Download">
              <Rows>
                {EXPORTS.map((entry) => (
                  <TintRow icon={entry.icon} key={entry.id} onPress={() => setPicked(entry)} title={entry.label} />
                ))}
              </Rows>
            </Section>
          ) : null}

          <Section
            action={
              owner && calls?.byHostel.length ? (
                <Button
                  icon="download"
                  label="CSV"
                  loading={busy}
                  onPress={() => void download(QUESTIONCALL_CSV_URL, "questioncall", "QuestionCall", "csv")}
                  size="sm"
                  variant="ghost"
                />
              ) : undefined
            }
            title="QuestionCall"
          >
            <Figures
              items={[
                { label: "Taps", loading: questionCall.loading, value: calls?.summary.totalClicks },
                { label: "Residents", loading: questionCall.loading, value: calls?.summary.uniqueResidents },
                { label: "Joined", loading: questionCall.loading, tone: "success", value: calls ? `${calls.summary.conversions} (${calls.summary.conversionRate}%)` : undefined },
              ]}
            />
            {calls?.byHostel.length ? (
              <Rows>
                {calls.byHostel.map((row) => (
                  <TintRow icon="hostel" key={row.hostelId} subtitle={`${row.clicks} taps · ${row.conversions} joined`} title={row.hostelName} tone="neutral" value={`${row.conversionRate}%`} />
                ))}
              </Rows>
            ) : null}
          </Section>

          {owner && status ? (
            <Section title="Backup">
              {status.backup ? (
                <View>
                  <FactRow label="Last backup" value={`${dates.dateTime(status.backup.at)}${status.backup.stale ? " · late" : ""}`} />
                  <FactRow label="Collections" value={String(status.backup.collections)} />
                  <FactRow
                    label="Restore test"
                    value={!status.drill ? "Never run" : status.drill.ok ? `Passed ${dates.date(status.drill.at)}` : `Failed ${dates.date(status.drill.at)}`}
                  />
                </View>
              ) : (
                <Quiet icon="alert-circle" tone="danger">
                  No backup found.
                </Quiet>
              )}
            </Section>
          ) : null}
        </View>
      )}

      <DownloadSheet
        busy={busy}
        onClose={() => setPicked(null)}
        onDownload={({ format, months }) => picked && void download(platformReportUrl(picked.id, format, months), `${picked.id}-report`, `${picked.label} report`, format)}
        open={picked !== null}
        title={picked ? `${picked.label} report` : "Report"}
      />
    </Screen>
  );
}
