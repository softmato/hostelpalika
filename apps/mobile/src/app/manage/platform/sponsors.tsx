import { useState } from "react";
import { View } from "react-native";

import { Figures, Quiet, Rows, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { deleteSponsor, listSponsors, type OwnerSponsor, saveSponsor } from "@/lib/platform-owner-api";
import type { Shape, ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/** Sponsors — paid places in the community, highest priority first (web `platform-sponsors-page`). */

const SPEC: ShapeSpec = {
  fields: {
    name: { label: "Name" },
    kind: {
      label: "Type",
      options: [
        { label: "College", value: "COLLEGE" },
        { label: "Hostel", value: "HOSTEL" },
        { label: "Business", value: "BUSINESS" },
        { label: "Other", value: "OTHER" },
      ],
    },
    subtitle: { hint: "Dillibazar, Kathmandu" },
    highlight: { hint: "One short offer line." },
    imageUrl: { label: "Image", upload: "image" },
    linkUrl: { hint: "https://", label: "Link" },
    ctaLabel: { label: "Button label" },
    accentColor: { hint: "Shown while there is no image, like #0a8a4b.", label: "Accent colour" },
    priority: { hint: "Higher shows first." },
    startsAt: { hint: "2026-12-31. Empty starts now.", label: "Starts" },
    endsAt: { hint: "2026-12-31. Empty never ends.", label: "Ends" },
  },
};

const BLANK: Shape = {
  accentColor: "#0a8a4b",
  ctaLabel: "View",
  endsAt: "",
  highlight: "",
  imageUrl: "",
  kind: "COLLEGE",
  linkUrl: "",
  name: "",
  priority: 0,
  startsAt: "",
  subtitle: "",
};

const formOf = (sponsor: OwnerSponsor): Shape =>
  Object.fromEntries(
    Object.keys(BLANK).map((key) => {
      const value = sponsor[key as keyof OwnerSponsor];
      return [key, key === "startsAt" || key === "endsAt" ? String(value ?? "").slice(0, 10) : value];
    }),
  );

/** The schema reads dates: an empty box is left out, never sent as "". */
const payloadOf = ({ endsAt, startsAt, ...rest }: Shape): Shape => ({ ...rest, ...(startsAt ? { startsAt } : {}), ...(endsAt ? { endsAt } : {}) });

export default function SponsorsScreen() {
  const list = useResource(listSponsors, { cacheKey: "platform:sponsors" });
  const [open, setOpen] = useState<OwnerSponsor | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; record: Shape } | null>(null);
  const rows = list.data?.sponsors ?? [];

  async function run(work: () => Promise<unknown>, done: string) {
    setOpen(null);
    try {
      await work();
      toastSuccess(done);
      list.refresh();
    } catch (error) {
      toastError("Not saved", readApiError(error));
    }
  }

  return (
    <Screen
      header={
        <AppBar
          actions={<Button icon="add" label="Add" onPress={() => setEditing({ id: null, record: BLANK })} size="sm" variant="ghost" />}
          showBack
          title="Sponsors"
        />
      }
      onRefresh={list.refresh}
      refreshing={list.refreshing}
      scroll
    >
      <View className="gap-6 pt-2">
        <Figures
          items={[
            { label: "Live", loading: list.loading, tone: "success", value: list.data?.summary.live },
            { label: "Views", loading: list.loading, value: rows.reduce((sum, row) => sum + row.impressionCount, 0) },
            { label: "Clicks", loading: list.loading, value: rows.reduce((sum, row) => sum + row.clickCount, 0) },
          ]}
        />
        {list.loading ? (
          <SkeletonRows rows={5} />
        ) : list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : rows.length === 0 ? (
          <Quiet icon="megaphone" tone="neutral">
            No sponsor yet.
          </Quiet>
        ) : (
          <Rows>
            {rows.map((row) => (
              <TintRow
                icon="megaphone"
                key={row.id}
                onPress={() => setOpen(row)}
                subtitle={`${row.impressionCount} views · ${row.clickCount} clicks · priority ${row.priority}`}
                title={row.name}
                tone={row.isActive ? "success" : "neutral"}
                value={row.isActive ? "Live" : "Paused"}
              />
            ))}
          </Rows>
        )}
      </View>

      <Sheet onClose={() => setOpen(null)} open={open !== null} title={open?.name ?? ""}>
        {open ? (
          <View className="pb-2">
            <TintRow
              icon="pencil"
              title="Edit"
              onPress={() => {
                setEditing({ id: open.id, record: formOf(open) });
                setOpen(null);
              }}
            />
            <TintRow
              icon={open.isActive ? "pause-circle" : "play-circle"}
              title={open.isActive ? "Pause" : "Make live"}
              onPress={() => void run(() => saveSponsor(open.id, { isActive: !open.isActive }), open.isActive ? "Paused" : "Live")}
            />
            <TintRow icon="arrow-up" title="Move up" onPress={() => void run(() => saveSponsor(open.id, { priority: open.priority + 1 }), "Moved up")} />
            <TintRow icon="arrow-down" title="Move down" onPress={() => void run(() => saveSponsor(open.id, { priority: open.priority - 1 }), "Moved down")} />
            <TintRow
              tone="danger"
              icon="trash"
              title="Delete"
              onPress={() => {
                const sponsor = open;
                setOpen(null);
                openConfirm({
                  confirmLabel: "Delete",
                  destructive: true,
                  message: "Its views and clicks go with it.",
                  onConfirm: () => run(() => deleteSponsor(sponsor.id), "Sponsor deleted"),
                  title: `Delete ${sponsor.name}?`,
                });
              }}
            />
          </View>
        ) : null}
      </Sheet>

      <RecordSheet
        key={editing?.id ?? "new"}
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          await saveSponsor(editing?.id ?? null, payloadOf(next));
          list.refresh();
        }}
        open={editing !== null}
        record={editing?.record ?? BLANK}
        spec={SPEC}
        title={editing?.id ? "Edit sponsor" : "New sponsor"}
      />
    </Screen>
  );
}
