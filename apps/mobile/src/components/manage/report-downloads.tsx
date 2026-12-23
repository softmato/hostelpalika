import { addBsMonths } from "@hostel/calendar/bs";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

import { branchesFromMain } from "@/components/hostel-switcher";
import {
  type DownloadChoice,
  DownloadSheet,
  spanPeriods,
} from "@/components/manage/download-sheet";
import { Glyph, type GlyphName } from "@/components/ui/glyph";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetRow } from "@/components/ui/sheet";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import {
  type ReportExport,
  overallPdfPath,
  performanceReportPdfPath,
  statementPdfPath,
} from "@/lib/admin-manage-api";
import { API_BASE_URL } from "@/lib/api";
import { readApiError } from "@/lib/api-contract";
import { downloadToDevice } from "@/lib/documents";
import { toastError } from "@/lib/toast";

type DocId = ReportExport | "month" | "statement";

/** `branches`: the server can also print it for several hostels in one PDF. */
const DOCS: {
  branches?: true;
  icon: GlyphName;
  id: DocId;
  note: string;
  title: string;
}[] = [
  { branches: true, icon: "bar-chart", id: "month", note: "Rent, residents, rooms and listing", title: "Monthly report" },
  { branches: true, icon: "receipt", id: "statement", note: "Every payment and expense", title: "Statement" },
  { icon: "wallet", id: "payments", note: "Billed, paid and left, month by month", title: "Rent by month" },
  { icon: "people", id: "residents", note: "How many checked in each month", title: "New residents" },
  { icon: "chatbox-ellipses", id: "complaints", note: "How many, and days to fix", title: "Complaints" },
  { icon: "bed", id: "occupancy", note: "Full and empty, today", title: "Beds" },
];

/** What the export route takes: no custom range there. */
const EXPORT_SPANS = ["1", "3", "6", "12", "0"] as const;

/** Main hostel only: which hostels a download covers. */
const SCOPES = [
  { label: "This hostel", value: "this" },
  { label: "All branches", value: "all" },
  { label: "Choose", value: "pick" },
] as const;
type Scope = (typeof SCOPES)[number]["value"];

/**
 * Every file the Reports screen hands over, in one list. The monthly report
 * downloads on the tap; the rest ask how far back and which file first.
 */
export function ReportDownloads({
  earliest,
  onClose,
  open,
  period,
}: {
  /** The first month with money on record, for a statement of everything. */
  earliest: string;
  onClose: () => void;
  open: boolean;
  /** The month on screen. */
  period: string;
}) {
  const dates = useDates();
  const { colors } = useAppTheme();
  const hostels = useMemo(() => branchesFromMain(), []);
  const [scope, setScope] = useState<Scope>("this");
  const [picked, setPicked] = useState<string[]>([]);
  const [asking, setAsking] = useState<DocId | null>(null);
  const [busy, setBusy] = useState(false);
  const many = hostels.length > 1 && scope !== "this";
  const docs = many ? DOCS.filter((doc) => doc.branches) : DOCS;
  const asked = DOCS.find((doc) => doc.id === asking);

  const close = useCallback(() => {
    setAsking(null);
    onClose();
  }, [onClose]);

  // `downloadToDevice` reports into the toaster and the shade itself; `busy`
  // only stops a second tap.
  const save = async (path: string, fileName: string, label: string, extension: "csv" | "pdf" = "pdf") => {
    setBusy(true);
    try {
      await downloadToDevice({
        extension,
        fileName,
        label,
        mimeType: extension === "pdf" ? "application/pdf" : "text/csv",
        url: `${API_BASE_URL}${path}`,
      });
    } catch (error) {
      toastError("Could not download", readApiError(error, "The download did not finish."));
    } finally {
      setBusy(false);
    }
  };

  const pick = (doc: (typeof DOCS)[number]) => {
    if (busy) return;

    if (many) {
      const ids = scope === "pick" ? picked : undefined;
      if (ids?.length === 0) {
        toastError("Pick a hostel", "Choose at least one hostel to include.");
        return;
      }
      const kind = doc.id === "month" ? "report" : "statement";
      close();
      void save(
        overallPdfPath(kind, period, ids),
        `branches-${kind}-${period}`,
        `${dates.period(period)} ${kind} · ${ids ? `${ids.length} hostels` : "all branches"}`,
      );
      return;
    }

    if (doc.id === "month") {
      close();
      void save(performanceReportPdfPath(period), `performance-${period}`, `${dates.period(period)} report`);
      return;
    }

    setAsking(doc.id);
  };

  const download = ({ format, months }: DownloadChoice) => {
    if (!asked) return;
    close();

    if (asked.id === "statement") {
      const { from, to } = spanPeriods(months, period, earliest, addBsMonths);
      void save(
        statementPdfPath(from, to),
        from === to ? `statement-${from}` : `statement-${from}-to-${to}`,
        from === to ? `${dates.period(from)} statement` : `${dates.period(from)} to ${dates.period(to)} statement`,
      );
      return;
    }

    void save(
      `/api/v1/hostel-admin/reports/export?report=${asked.id}&format=${format}&months=${months}`,
      `${asked.id}-report`,
      asked.title,
      format,
    );
  };

  return (
    <>
      <Sheet onClose={close} open={open && !asking} title="Download">
        <View className="gap-4 pb-2">
          {hostels.length > 1 ? (
            <View className="gap-2">
              <Segmented onChange={setScope} options={SCOPES} value={scope} />
              {scope === "pick"
                ? hostels.map((hostel) => {
                    const on = picked.includes(hostel.id);
                    return (
                      <SheetRow
                        key={hostel.id}
                        label={hostel.name}
                        onPress={() =>
                          setPicked((list) => (on ? list.filter((id) => id !== hostel.id) : [...list, hostel.id]))
                        }
                        selected={on}
                        subtitle={hostel.isBranch ? hostel.branchLabel || "Branch" : "Main hostel"}
                        trailing={on ? <Glyph color={colors.primary} name="checkmark" size={18} /> : null}
                      />
                    );
                  })
                : null}
            </View>
          ) : null}

          <View>
            {docs.map((doc, index) => {
              const now = doc.id === "month" || many;

              return (
                <View key={doc.id}>
                  {index > 0 ? <RowDivider inset /> : null}
                  <ListRow
                    icon={doc.icon}
                    iconBgColor={colors.primary}
                    iconColor={colors.primaryForeground}
                    onPress={() => pick(doc)}
                    right={
                      <Glyph
                        color={now ? colors.primary : colors.mutedForeground}
                        name={now ? "download" : "chevron-forward"}
                        size={now ? 20 : 18}
                      />
                    }
                    subtitle={now ? `${dates.period(period)} · PDF` : doc.note}
                    title={doc.title}
                  />
                </View>
              );
            })}
          </View>
        </View>
      </Sheet>

      <DownloadSheet
        busy={busy}
        // The statement has one printed form; beds are as they stand today.
        formats={asking === "statement" ? ["pdf"] : undefined}
        onClose={close}
        onDownload={download}
        open={asking !== null}
        spans={asking === "occupancy" ? [] : asking === "statement" ? undefined : EXPORT_SPANS}
        title={asked?.title}
      />
    </>
  );
}
