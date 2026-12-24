import { SUPPORT_FILTERS, type SupportFilter, supportStage } from "@hostel/constants/support";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { Figures, Quiet, Rows, Section, type Tint, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { formatTime } from "@/lib/format";
import { getPlatformHostelList, type HostelListPage, type PlatformHostel, statusLabel } from "@/lib/platform-admin-api";
import { endSupportSession, listSupportSessions, type SupportSession } from "@/lib/platform-owner-api";
import { enterSupport, openSupport } from "@/lib/support-session";
import { toastError, toastSuccess } from "@/lib/toast";

const PAST_SHOWN = 10;

/** A plan suspension runs beside the listing's own status, so it is read first. */
function standing(hostel: PlatformHostel): { label: string; tone: Tint } {
  if (hostel.suspension) {
    return hostel.suspension.stage === "SUSPENDED" ? { label: "Suspended", tone: "danger" } : { label: "Suspending", tone: "warning" };
  }
  if (hostel.status === "PUBLISHED") return { label: "Live", tone: "success" };
  return {
    label: statusLabel(hostel.status),
    tone: hostel.status === "APPROVED" ? "brand" : hostel.status === "SUSPENDED" || hostel.status === "REJECTED" ? "danger" : "neutral",
  };
}

/**
 * Support — open any hostel's own portal as its admin for one hour (web
 * `platform-support-page`). The portals open now come first, then the hostels,
 * live ones unless another filter is picked. The PIN is the superadmin's own;
 * the hostel is told and can read every change made.
 */
export default function SupportScreen() {
  const dates = useDates();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SupportFilter>("live");
  const [city, setCity] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [allPast, setAllPast] = useState(false);
  const [entering, setEntering] = useState<string | null>(null);
  const [asking, setAsking] = useState<PlatformHostel | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const needle = useDebouncedValue(query.trim(), 300);

  const read = useCallback(
    (page?: number) => getPlatformHostelList({ city: city || undefined, page, search: needle || undefined, stage: supportStage(filter) }),
    [city, filter, needle],
  );
  const load = useCallback(() => read(), [read]);
  const hostels = useResource<HostelListPage>(load, { cacheKey: `platform:support:hostels:${filter}|${city}|${needle}` });
  const sessions = useResource(listSupportSessions, { cacheKey: "platform:support:sessions" });

  // Kept from the last answer, so the chips stay put while another filter loads.
  const [counts, setCounts] = useState<HostelListPage["counts"]>();
  const [cities, setCities] = useState<string[]>([]);
  if (hostels.data?.counts && hostels.data.counts !== counts) setCounts(hostels.data.counts);
  if (hostels.data?.cities && hostels.data.cities.join() !== cities.join()) setCities(hostels.data.cities);

  const rows = hostels.data?.hostels ?? [];
  const pagination = hostels.data?.pagination;
  const open = (sessions.data ?? []).filter((row) => row.isActive && Date.parse(row.expiresAt) > now);
  const past = (sessions.data ?? []).filter((row) => !open.includes(row));
  const anyOpen = open.length > 0;

  // An hour that runs out while this screen is up leaves "Open now" by itself.
  useEffect(() => {
    if (!anyOpen) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [anyOpen]);

  async function loadMore() {
    if (!pagination?.hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await read(pagination.page + 1);
      hostels.setData((current) => (current ? { ...next, hostels: [...current.hostels, ...next.hostels] } : next));
    } catch (error) {
      toastError("Not loaded", readApiError(error));
    } finally {
      setLoadingMore(false);
    }
  }

  async function end(session: SupportSession) {
    try {
      await endSupportSession(session.id);
      toastSuccess("Support access ended", session.hostelName);
      sessions.refresh();
    } catch (error) {
      toastError("Not ended", readApiError(error));
    }
  }

  async function enter(session: SupportSession) {
    setEntering(session.id);
    try {
      await enterSupport(session);
    } catch (error) {
      toastError("Not opened", readApiError(error, error instanceof Error ? error.message : undefined));
      sessions.refresh();
    } finally {
      setEntering(null);
    }
  }

  return (
    <Screen
      header={<AppBar showBack title="Support" />}
      onRefresh={() => {
        hostels.refresh();
        sessions.refresh();
      }}
      refreshing={hostels.refreshing}
      scroll
    >
      <View className="gap-6 pt-2">
        {anyOpen ? (
          <Section count={open.length} title="Open now">
            <Rows>
              {open.map((session) => (
                <TintRow
                  icon="shield-checkmark"
                  key={session.id}
                  right={
                    <View className="flex-row items-center gap-2">
                      {session.isMine ? (
                        <Button label="Open" loading={entering === session.id} onPress={() => void enter(session)} size="sm" />
                      ) : null}
                      <Button label="End" onPress={() => void end(session)} size="sm" variant="outline" />
                    </View>
                  }
                  subtitle={`Until ${formatTime(session.expiresAt)} · ${session.changes} ${session.changes === 1 ? "change" : "changes"}\n${session.adminName}${session.isMine ? "" : " · on another device"}`}
                  title={session.hostelName}
                  tone="warning"
                />
              ))}
            </Rows>
          </Section>
        ) : null}

        <Section title="Hostels">
          <View className="gap-3">
            <Input autoCorrect={false} onChangeText={setQuery} placeholder="Hostel name, area or city" value={query} />
            <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
              {SUPPORT_FILTERS.map((entry) => (
                <Chip
                  key={entry.key}
                  label={counts?.[entry.key] === undefined ? entry.label : `${entry.label} · ${counts[entry.key]}`}
                  onPress={() => setFilter(entry.key)}
                  tone={filter === entry.key ? "brand" : "neutral"}
                />
              ))}
            </ScrollView>
            {cities.length > 1 ? (
              <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
                {["", ...cities].map((name) => (
                  <Chip key={name || "any"} label={name || "Any city"} onPress={() => setCity(name)} tone={city === name ? "brand" : "neutral"} />
                ))}
              </ScrollView>
            ) : null}
            {hostels.loading ? (
              <SkeletonRows rows={5} />
            ) : hostels.error ? (
              <ErrorState message={hostels.error} onRetry={hostels.reload} />
            ) : rows.length === 0 ? (
              <>
                <Quiet icon="search" tone="neutral">
                  {needle || city ? "No hostel matches." : "No hostels here."}
                </Quiet>
                {filter !== "all" && (needle || city) ? (
                  <Button label="Search all hostels" onPress={() => setFilter("all")} variant="outline" />
                ) : null}
              </>
            ) : (
              <Rows>
                {rows.map((hostel) => {
                  const status = standing(hostel);
                  const place = [hostel.location.area, hostel.location.city, hostel.branchOf ? `Branch of ${hostel.branchOf.name}` : null];
                  return (
                    <TintRow
                      icon="hostel"
                      key={hostel.id}
                      onPress={() => {
                        const live = open.find((row) => row.hostelId === hostel.id && row.isMine);
                        if (live) void enter(live);
                        else setAsking(hostel);
                      }}
                      subtitle={[place, [hostel.owner?.name, hostel.owner?.phone]]
                        .map((line) => line.filter(Boolean).join(" · "))
                        .filter(Boolean)
                        .join("\n")}
                      title={hostel.name}
                      tone={status.tone}
                      value={status.label}
                    />
                  );
                })}
              </Rows>
            )}
            {pagination?.hasMore && !hostels.loading ? (
              <Button label={`Show more · ${rows.length} of ${pagination.total}`} loading={loadingMore} onPress={() => void loadMore()} variant="outline" />
            ) : null}
          </View>
        </Section>

        <Section title="Past sessions">
          {sessions.loading ? (
            <SkeletonRows rows={3} />
          ) : past.length === 0 ? (
            <Quiet tone="neutral">{sessions.error ?? "No past sessions yet."}</Quiet>
          ) : (
            <View className="gap-3">
              <Rows>
                {past.slice(0, allPast ? undefined : PAST_SHOWN).map((session) => (
                  <TintRow
                    icon="shield-checkmark"
                    key={session.id}
                    right={<Text variant="caption">{`Ended ${formatTime(session.endedAt ?? session.expiresAt)}`}</Text>}
                    subtitle={`${session.adminName} · ${dates.dateTime(session.createdAt)} · ${session.changes} ${session.changes === 1 ? "change" : "changes"}`}
                    title={session.hostelName}
                    tone="neutral"
                  />
                ))}
              </Rows>
              {!allPast && past.length > PAST_SHOWN ? (
                <Button label={`Show all ${past.length}`} onPress={() => setAllPast(true)} variant="outline" />
              ) : null}
            </View>
          )}
        </Section>
      </View>

      <Sheet onClose={() => setAsking(null)} open={asking !== null} title={asking?.name ?? ""}>
        {asking ? (
          <View className="gap-4">
            <HostelFacts hostel={asking} />
            <PinForm hostelId={asking.id} key={asking.id} onDone={() => setAsking(null)} />
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

/** What the web's table shows beside the name, and why it is suspended. */
function HostelFacts({ hostel }: { hostel: PlatformHostel }) {
  const dates = useDates();
  const { totalBeds = 0, vacantBeds = 0 } = hostel.capacitySummary ?? {};
  const lastIn = hostel.portals?.find((portal) => portal.role === "HOSTEL_ADMIN")?.lastOpenedAt;
  const status = standing(hostel);

  return (
    <View className="gap-1">
      <Figures
        items={[
          { label: "Status", tone: status.tone, value: status.label },
          { label: "Beds taken", value: totalBeds > 0 ? `${Math.max(0, totalBeds - vacantBeds)}/${totalBeds}` : "—" },
        ]}
      />
      <Text variant="caption">{`Admin last in: ${lastIn ? dates.dateTime(lastIn) : "never"}`}</Text>
      {hostel.suspension?.reason ? <Text variant="caption">{statusLabel(hostel.suspension.reason)}</Text> : null}
    </View>
  );
}

function PinForm({ hostelId, onDone }: { hostelId: string; onDone: () => void }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    try {
      await openSupport(hostelId, pin);
      onDone();
    } catch (caught) {
      setPin("");
      setError(readApiError(caught, caught instanceof Error ? caught.message : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="gap-4 pb-2">
      <Text variant="muted">Opens for 1 hour. The hostel is told.</Text>
      <Input
        autoFocus
        error={error}
        keyboardType="number-pad"
        label="Your PIN"
        maxLength={4}
        onChangeText={(text) => setPin(text.replace(/\D/g, ""))}
        secure
        value={pin}
      />
      <Button disabled={pin.length !== 4} label="Open portal" loading={busy} onPress={() => void open()} />
    </View>
  );
}
