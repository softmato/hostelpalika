import { useCallback, useState } from "react";
import { View } from "react-native";

import { Quiet, Rows, Section, TintRow } from "@/components/platform-ui";
import { ShapeEditor } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { useDates } from "@/hooks/use-dates";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { getPlatformHostelList, statusLabel } from "@/lib/platform-admin-api";
import { getSiteConfig, listAnnouncements, saveConfigSection, sendAnnouncement, sendHostelNotice } from "@/lib/platform-owner-api";
import { isRecord, type Shape, type ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Announcements — words from HostelPalika: a notification to residents, a
 * message to hostel owners by email and push, or a sheet that opens inside the
 * app (web Website Config › Announcements and the listings' "Send notice").
 */

type Tab = "app" | "owners" | "residents";

const RESIDENT_SPEC: ShapeSpec = {
  fields: {
    title: {},
    body: { label: "Message", multiline: true },
    priority: {
      options: [
        { label: "Low", value: "LOW" },
        { label: "Normal", value: "NORMAL" },
        { label: "High", value: "HIGH" },
        { label: "Urgent", value: "URGENT" },
      ],
    },
  },
};

const APP_SPEC: ShapeSpec = {
  fields: {
    id: { hidden: true },
    enabled: { hidden: true },
    title: {},
    message: { multiline: true },
    audience: {
      label: "Who sees it",
      options: [
        { label: "Everyone", value: "EVERYONE" },
        { label: "Hostel staff", value: "HOSTEL_STAFF" },
        { label: "Residents", value: "RESIDENTS" },
        { label: "Guardians", value: "GUARDIANS" },
      ],
    },
    link: { hint: "Optional. https://" },
    buttonLabel: { hint: "Optional.", label: "Button text" },
  },
};

const EMPTY_NOTICE: Shape = { audience: "EVERYONE", buttonLabel: "", enabled: false, id: "", link: "", message: "", title: "" };
const EMPTY_RESIDENT: Shape = { body: "", priority: "NORMAL", title: "" };

const filled = (value: unknown) => typeof value === "string" && value.trim().length >= 2;

export default function AnnouncementsScreen() {
  const [tab, setTab] = useState<Tab>("residents");

  return (
    <Screen header={<AppBar showBack title="Announcements" />} scroll>
      <View className="gap-5 pt-2">
        <Segmented
          onChange={setTab}
          options={[
            { label: "Residents", value: "residents" },
            { label: "Owners", value: "owners" },
            { label: "In the app", value: "app" },
          ]}
          value={tab}
        />
        {tab === "residents" ? <Residents /> : tab === "owners" ? <Owners /> : <InApp />}
      </View>
    </Screen>
  );
}

function Residents() {
  const dates = useDates();
  const sent = useResource(listAnnouncements, { cacheKey: "platform:announcements" });
  const [draft, setDraft] = useState<Shape>(EMPTY_RESIDENT);
  const [busy, setBusy] = useState(false);

  const send = () =>
    openConfirm({
      confirmLabel: "Send",
      message: "Every resident of every hostel gets it.",
      onConfirm: async () => {
        setBusy(true);
        try {
          const campaign = await sendAnnouncement({ ...draft, category: "PLATFORM", hostelIds: [] });
          toastSuccess("Sent", `${campaign.recipientCount} people`);
          setDraft(EMPTY_RESIDENT);
          sent.refresh();
        } catch (error) {
          toastError("Not sent", readApiError(error));
        } finally {
          setBusy(false);
        }
      },
      title: `Send “${String(draft.title).trim()}”?`,
    });

  return (
    <View className="gap-6">
      <View className="gap-4">
        <ShapeEditor onChange={setDraft} spec={RESIDENT_SPEC} value={draft} />
        <Button disabled={!filled(draft.title) || !filled(draft.body)} label="Send to residents" loading={busy} onPress={send} />
      </View>
      <Section title="Sent before">
        {sent.loading ? (
          <SkeletonRows rows={4} />
        ) : !sent.data?.length ? (
          <Quiet tone="neutral">{sent.error ?? "Nothing sent yet."}</Quiet>
        ) : (
          <Rows>
            {sent.data.map((row) => (
              <TintRow
                icon="megaphone"
                key={row.id}
                subtitle={`${dates.date(row.sentAt ?? row.scheduledFor)} · ${row.stats.read} of ${row.recipientCount} read`}
                title={row.title}
                tone={row.status === "SENT" ? "success" : "neutral"}
                value={row.status === "SENT" ? undefined : statusLabel(row.status)}
              />
            ))}
          </Rows>
        )}
      </Section>
    </View>
  );
}

function Owners() {
  const [query, setQuery] = useState("");
  const needle = useDebouncedValue(query.trim(), 300);
  const load = useCallback(() => getPlatformHostelList({ search: needle || undefined }), [needle]);
  const hostels = useResource(load, { cacheKey: `platform:announcements:hostels:${needle}` });
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const [channels, setChannels] = useState<string[]>(["EMAIL", "PUSH"]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const isPicked = (id: string) => picked.some((row) => row.id === id);
  const toggle = (row: { id: string; name: string }) =>
    setPicked((current) => (current.some((item) => item.id === row.id) ? current.filter((item) => item.id !== row.id) : [...current, { id: row.id, name: row.name }]));

  const send = () =>
    openConfirm({
      confirmLabel: "Send",
      message: `“${title.trim()}” goes to ${picked.length === 1 ? picked[0]!.name : `${picked.length} hostels`}.`,
      onConfirm: async () => {
        setBusy(true);
        try {
          const result = await sendHostelNotice({ body: body.trim(), channels, hostelIds: picked.map((row) => row.id), title: title.trim() });
          const missed = result.results.filter((row) => row.reason);
          if (missed.length) toastError(`Did not reach ${missed.length} of ${result.total}`, missed.map((row) => `${row.hostelName}: ${row.reason}`).join("\n"));
          else toastSuccess("Sent", `${result.emailed} by email, ${result.pushed} by push`);
          setTitle("");
          setBody("");
          setPicked([]);
        } catch (error) {
          toastError("Not sent", readApiError(error));
        } finally {
          setBusy(false);
        }
      },
      title: "Send to hostel owners?",
    });

  return (
    <View className="gap-4">
      <Input autoCorrect={false} label="Hostels" onChangeText={setQuery} placeholder="Hostel name, area or city" value={query} />
      {picked.length ? (
        <View className="flex-row flex-wrap gap-2">
          {picked.map((row) => (
            <Chip key={row.id} label={`${row.name}  ×`} onPress={() => toggle(row)} tone="brand" />
          ))}
        </View>
      ) : null}
      {hostels.loading ? (
        <SkeletonRows rows={3} />
      ) : (
        <Rows>
          {(hostels.data?.hostels ?? [])
            .filter((row) => !isPicked(row.id))
            .slice(0, needle ? 8 : 4)
            .map((row) => (
              <TintRow icon="add" key={row.id} onPress={() => toggle(row)} subtitle={row.location.area} title={row.name} tone="neutral" />
            ))}
        </Rows>
      )}
      <ChoiceChips
        label="Send by"
        onToggle={(value) => setChannels((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]))}
        options={[
          { label: "Email", value: "EMAIL" },
          { label: "Push", value: "PUSH" },
        ]}
        value={channels}
      />
      <Input label="Title" maxLength={120} onChangeText={setTitle} value={title} />
      <Input label="Message" maxLength={2000} multiline onChangeText={setBody} value={body} />
      <Button disabled={!picked.length || !channels.length || !filled(title) || !filled(body)} label="Send to owners" loading={busy} onPress={send} />
    </View>
  );
}

function InApp() {
  const load = useCallback(async (): Promise<Shape> => {
    const notice = (await getSiteConfig()).appNotice;
    return isRecord(notice) ? notice : EMPTY_NOTICE;
  }, []);
  const saved = useResource(load, { cacheKey: "platform:announcements:app", refetchOnFocus: false });
  const [draft, setDraft] = useState<Shape | null>(null);
  const [busy, setBusy] = useState(false);
  const value = draft ?? saved.data ?? EMPTY_NOTICE;

  async function save(enabled: boolean) {
    setBusy(true);
    try {
      // A new id is what makes it open again for people who closed the last one.
      const next = { ...EMPTY_NOTICE, ...value, enabled, id: enabled ? Date.now().toString(36) : value.id };
      await saveConfigSection("appNotice", next);
      saved.setData(() => next);
      setDraft(null);
      toastSuccess(enabled ? "Showing in the app" : "Taken down");
    } catch (error) {
      toastError("Not saved", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  if (saved.loading) return <SkeletonRows rows={5} />;

  return (
    <View className="gap-4">
      {saved.data?.enabled ? (
        <Rows>
          <TintRow
            icon="megaphone"
            right={<Button label="Take down" loading={busy} onPress={() => void save(false)} size="sm" variant="outline" />}
            subtitle="Opens once for each person"
            title={String(saved.data.title || "Live now")}
            tone="success"
          />
        </Rows>
      ) : null}
      <ShapeEditor onChange={setDraft} spec={APP_SPEC} value={value} />
      <Button
        disabled={!filled(value.title) || !filled(value.message)}
        label="Show in the app"
        loading={busy}
        onPress={() =>
          openConfirm({
            confirmLabel: "Show",
            message: "It opens over the app the next time they use it.",
            onConfirm: () => save(true),
            title: `Show “${String(value.title).trim()}”?`,
          })
        }
      />
    </View>
  );
}
