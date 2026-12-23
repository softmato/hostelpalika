import { roomTypeLabel } from "@hostel/constants/room-types";
import { OverallTabScreen } from "@/components/overall-views";
import { useIsOverall } from "@/components/hostel-switcher";
import { router } from "expo-router";
import { useDeferredValue, useMemo, useState } from "react";
import { Linking, View } from "react-native";

import { AdminSearchBar } from "@/components/admin-search-bar";
import { NotificationBell } from "@/components/notification-bell";
import { PersonAvatar } from "@/components/ui/avatar";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { FloatingButton } from "@/components/ui/floating-button";
import { IconButton } from "@/components/ui/icon-button";
import { CardRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sections } from "@/components/ui/sections";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SwipeRow } from "@/components/ui/swipe-row";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import type { AdminResident } from "@/lib/admin-api";
import { adminQuery, prefetchAdminResident } from "@/lib/admin-queries";
import {
  type RosterSegment,
  rosterSegmentRows,
  rosterSummary,
  toCheckIn,
  searchResidents,
} from "@/lib/admin-roster";
import { KycFrost } from "@/components/kyc-frost";
import { SubmittedRow, useSubmitted } from "@/components/manage/submitted";
import { saveCsvToDevice } from "@/lib/documents";
import { humanizeEnum } from "@/lib/format";
import { promptKyc, useKycLock } from "@/lib/kyc-lock";
import { toastError } from "@/lib/toast";
import { toCsv } from "@hostel/calendar/csv";

/**
 * Residents — a directory, and shaped like one.
 *
 * ## Its own shape, not the group's banner
 *
 * The admin tabs each had the same painted band under the same painted bar for
 * a while, which made five different jobs look like one screen. This one leads
 * with **search in the bar**, because a directory is something you look *into*,
 * and because pinning the field means it is still there once you have scrolled
 * past the person you were after. No figures band: the counts that mattered are
 * on the segments, where they are also the control.
 *
 * ## Segments, not chips
 *
 * Three mutually exclusive views of one list, switching instantly — the case
 * Material 3 reserves segmented buttons for. Chips would imply two could be on
 * at once, and "living here" and "to move in" have no intersection to offer.
 *
 * **Living here is the default, not Everyone.** The list route is unfiltered, so
 * a hostel with turnover has former residents in the same array; opening on
 * `all` means opening on a list whose rows include people who left months ago.
 *
 * ## People only — the inquiries went back to the queue
 *
 * This screen used to open with a tinted block of new inquiries, on the argument
 * that a lead is the same subject as a roster. It is not: an inquiry is a
 * *decision waiting*, which is what the Action queue is, and putting it here
 * meant the one screen an admin opens to look somebody up began with something
 * else entirely — a second list, in the app's only accent block, above the
 * search results the field was filtering. Leads live on Alerts under their own
 * segment, and follow-up happens there.
 *
 * ## Swipe a row to call
 *
 * A row is already carrying a face, a name, a room, a number and a status. The
 * call button lives under a left pull rather than in a sixth column — see
 * `SwipeRow` — and rows for people with no phone number on file simply do not
 * move.
 *
 * ## The bar counts what is under it
 *
 * The subtitle used to read "40 people living here" no matter what the field or
 * the segments had narrowed the list to, so the one number on the screen
 * disagreed with the rows directly below it. It now describes the visible list,
 * and a search that finds nobody *here* says whether it would have found
 * somebody under a different segment instead of a flat "no resident matches".
 *
 * ## Why the search is client-side
 *
 * `residentListQuerySchema` takes a `q`, so a server search exists — but the
 * page this screen already holds is 50 rows, which is most hostels in full, and
 * a request per keystroke feels worse than filtering what is in hand. The
 * matching itself is `searchResidents`, where it is tested.
 *
 * ## It edits now, and the argument that said it should not was wrong
 *
 * This block used to read "no edit affordances": registering, moving in and out,
 * and changing status "all want documents, a deposit
 * figure or a room assignment in front of you", so they lived in the browser.
 * Every one of those is a thing a person does **standing in the hostel**, which
 * is where the phone is and the laptop is not. The rows open
 * `manage/resident/[id]`, and the button registers somebody.
 */
function BranchAdminResidentsScreen() {
  const dates = useDates();
  /*
   * Warmed by `prefetchAdminPortal` when the portal opens, so arriving here from
   * Home usually paints the roster rather than a spinner.
   */
  const rosterQuery = adminQuery.residents();
  const residents = useResource<AdminResident[]>(rosterQuery.load, {
    cacheKey: rosterQuery.key,
    topics: rosterQuery.topics,
  });

  // Forms from the hostel's one QR, and join requests left from the old link.
  const submitted = useSubmitted();

  const [typed, setQuery] = useState("");
  // Typing stays instant; the roster re-filters a beat behind the field.
  const query = useDeferredValue(typed);
  const [segment, setSegment] = useState<RosterSegment>("active");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [roomType, setRoomType] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);

  const everyone = useMemo(() => residents.data ?? [], [residents.data]);
  const roomTypes = useMemo(() => optionsOf(everyone, (row) => row.roomType, roomTypeLabel), [everyone]);
  const kinds = useMemo(() => optionsOf(everyone, (row) => row.residentType, humanizeEnum), [everyone]);
  const rows = useMemo(
    () => everyone.filter((row) => (!roomType || row.roomType === roomType) && (!kind || row.residentType === kind)),
    [everyone, kind, roomType],
  );
  const roster = useMemo(() => rosterSummary(rows), [rows]);

  const visible = useMemo(
    () => searchResidents(rosterSegmentRows(rows, segment), query),
    [query, rows, segment],
  );

  /*
   * How many people the same query would find with the segments out of the way.
   * Only consulted when the visible list is empty, and only to say so — a search
   * that quietly widened its own scope would leave the chosen segment lying
   * about what it is showing.
   */
  const groups = useMemo(() => [{ rows: visible }], [visible]);

  const elsewhere = useMemo(
    () => (query.trim() ? searchResidents(rows, query).length : 0),
    [query, rows],
  );

  const subtitle = useMemo(() => {
    if (query.trim()) {
      return visible.length === 1 ? "1 match" : `${visible.length} matches`;
    }

    if (segment === "pending") {
      return roster.pending === 1 ? "1 person to check in" : `${roster.pending} to check in`;
    }

    if (segment === "all") {
      return roster.total === 1 ? "1 record" : `${roster.total} records, past and present`;
    }

    return roster.active === 1 ? "1 person living here" : `${roster.active} people living here`;
  }, [query, roster, segment, visible.length]);

  const header = (
    <AdminSearchBar
      actions={
        <View className="flex-row items-center gap-1">
          <IconButton
            badge={(roomType ? 1 : 0) + (kind ? 1 : 0)}
            label="Filter and download"
            name="options"
            onPress={() => setFiltersOpen(true)}
          />
          <NotificationBell />
        </View>
      }
      onQueryChange={setQuery}
      placeholder="Search by name, phone or room"
      query={typed}
      subtitle={subtitle}
      title="Residents"
    />
  );

  const { locked } = useKycLock();

  const existingEntry = (
    <KycFrost frozen={locked} label="Your QR and existing residents">
    <View className="gap-3">
      <CardRow
        icon="qr-code"
        onPress={() => router.push("/manage/form-qr")}
        subtitle="New people and those already living here fill one form"
        title="Your QR"
      />
      <CardRow
        icon="document-text"
        onPress={() => router.push("/manage/existing-residents")}
        subtitle="Upload an Excel file or add them one by one"
        title="Add existing residents"
      />
    </View>
    </KycFrost>
  );

  /*
    Everyone who filled the form — a decision, so above the list, heading
    outside the card. Three at most here; the rest are one tap on. A row opens
    Check: staff pick the room and money, then add.
  */
  const submittedEntry = submitted.items.length ? (
    <View>
      <SectionHeader
        action={
          submitted.items.length > 3 ? (
            <Button
              label="See all"
              onPress={() => router.push("/manage/applications")}
              size="sm"
              variant="outline"
            />
          ) : undefined
        }
        title={`Just submitted · ${submitted.items.length}`}
      />
      <View className="gap-2">
        {submitted.items.slice(0, 3).map((item) => (
          <SubmittedRow item={item} key={`${item.kind}-${item.id}`} time={dates.date(item.at)} />
        ))}
      </View>
    </View>
  ) : null;

  if (residents.loading) {
    return (
      <Screen header={header} insideTabs>
        {/* The shape is known — search, tabs, then people. See Money's note. */}
        <SkeletonRows rows={7} />
      </Screen>
    );
  }

  if (residents.error || !residents.data) {
    return (
      <Screen header={header} insideTabs>
        <ErrorState
          message={residents.error ?? "The resident list could not be loaded."}
          onRetry={residents.reload}
        />
      </Screen>
    );
  }

  return (
    <Screen
      floating={
        <FloatingButton
          icon={locked ? "lock-closed" : "person-add"}
          label="Register a resident"
          onPress={() => (locked ? promptKyc() : router.push("/manage/resident/new"))}
        />
      }
      header={header}
      insideTabs
      ownScroll
      padded={false}
    >
      <Sections
        floating
        insideTabs
        footer={
          <View className="gap-4 pt-4">
            {/*
              People who were already living here before the hostel joined come in
              through their own list — the joining flow would charge them an
              admission fee. Up top while the roster is empty, which is exactly when
              a new hostel needs it; at the foot once it is not.
            */}
            {roster.total > 0 ? existingEntry : null}

            <Text className="px-1" variant="caption">{"Tap to open · swipe left to call"}</Text>
          </View>
        }
        groupKey={allKey}
        groups={visible.length === 0 ? [] : groups}
        header={
          <View className="gap-4 pb-4 pt-3">
            {submittedEntry}
            {roster.total === 0 ? existingEntry : null}

            <Segmented
              onChange={setSegment}
              options={[
                { count: roster.active, label: "Living here", value: "active" },
                { count: roster.pending, label: "To check in", value: "pending" },
                { count: roster.total, label: "Everyone", value: "all" },
              ]}
              value={segment}
            />

            {visible.length === 0 ? (
              <Card className="gap-3">
                <EmptyState
                  compact
                  description={
                    query && elsewhere > 0
                      ? `Nobody here matches “${query.trim()}”, but ${
                          elsewhere === 1 ? "one record does" : `${elsewhere} records do`
                        } under Everyone.`
                      : query
                        ? "No resident matches that. Try a name, a phone number or a room type."
                        : "Nobody is in this list yet."
                  }
                  title={query ? "No match in this list" : "Nobody to show"}
                />

                {query && elsewhere > 0 && segment !== "all" ? (
                  <Button
                    label="Search everyone"
                    onPress={() => setSegment("all")}
                    size="sm"
                    variant="outline"
                  />
                ) : null}
              </Card>
            ) : null}
          </View>
        }
        onRefresh={() => {
          residents.refresh();
          submitted.refresh();
        }}
        refreshing={residents.refreshing}
        renderRow={(resident) => {
          /*
           * One card per person, not one card of rows.
           *
           * A roster is a list of *people*, and people are the case where the
           * gap between cards earns its space: it is a stronger break than a
           * hairline, so a thumb scrolling forty rows lands on one person at a
           * time instead of reading down a table. The same change was made to
           * the Money list, from the same references.
           */
          const row = (
            <CardRow
              /*
               * A face per row — their own card photo, the same picture the
               * dossier and their own header show. Anyone who has not
               * uploaded one falls back to the initial circle, whose colour
               * is derived from the name, and that is what makes two
               * adjacent rows of a forty-person roster tell themselves
               * apart at a glance.
               */
              left={
                <PersonAvatar
                  image={resident.photo ?? resident.account?.image}
                  name={`${resident.firstName} ${resident.lastName}`.trim()}
                  size="md"
                />
              }
              /*
               * The row opens the record; calling is the swipe, and is also
               * one tap inside. Calling used to be the row's only action,
               * which meant a resident with no phone rendered identically to
               * one with a phone and silently did nothing when tapped — the
               * same trap §11.6 found on the Money screen.
               */
              onPress={() => router.push(`/manage/resident/${resident.id}`)}
              /*
                Touch-down starts the record's six requests, so the tap lands
                on a screen that is already loading rather than one that
                begins to. Only the row actually pressed — warming forty
                would be the request storm, not the fix.
              */
              onPressIn={() => prefetchAdminResident(resident.id)}
              right={
                // `shrink-0`: a long name is the thing allowed to truncate,
                // not the status, which is the only word on the row saying
                // whether this person is actually here.
                <View className="shrink-0">
                  {toCheckIn(resident) ? (
                    <Badge label="To check in" tone="warning" />
                  ) : (
                    <StatusPill status={resident.status} />
                  )}
                </View>
              }
              subtitle={[
                resident.roomNumber ? `Room ${resident.roomNumber}` : roomTypeLabel(resident.roomType),
                resident.phone,
                `${toCheckIn(resident) ? "Moves in" : "Since"} ${dates.date(resident.moveInDate)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              title={`${resident.firstName} ${resident.lastName}`.trim()}
            />
          );

          return resident.phone ? (
            <SwipeRow
              actionIcon="call"
              actionLabel="Call"
                onAction={() => void Linking.openURL(`tel:${resident.phone}`)}
            >
              {row}
            </SwipeRow>
          ) : (
            <View>{row}</View>
          );
        }}
        rowGap={12}
        rowKey={residentId}
      />

      <Sheet
        footer={
          <Button
            disabled={visible.length === 0}
            icon="download"
            label={visible.length === 1 ? "Download 1 resident" : `Download ${visible.length} residents`}
            onPress={() => {
              setFiltersOpen(false);
              void saveCsvToDevice({ csv: residentsCsv(visible), fileName: "residents", label: "Residents list" }).catch(
                (error: unknown) => toastError("Could not save the list", error instanceof Error ? error.message : undefined),
              );
            }}
            variant="outline"
          />
        }
        onClose={() => setFiltersOpen(false)}
        open={filtersOpen}
        title="Filter"
      >
        <View className="gap-5 pb-2">
          {roomTypes.length > 1 ? (
            <ChoiceChips
              label="Room type"
              onToggle={(value) => setRoomType((now) => (now === value ? null : value))}
              options={roomTypes}
              value={roomType}
            />
          ) : null}
          {kinds.length > 1 ? (
            <ChoiceChips
              label="Who"
              onToggle={(value) => setKind((now) => (now === value ? null : value))}
              options={kinds}
              value={kind}
            />
          ) : null}
          {roomTypes.length > 1 || kinds.length > 1 ? null : <Text variant="muted">Everyone here is the same kind.</Text>}
        </View>
      </Sheet>
    </Screen>
  );
}

/**
 * With Overall picked in the switcher this tab answers for every branch at
 * once (`components/overall-views.tsx`); otherwise it is the one branch's screen.
 */
/** Only the values people here actually have, so no chip leads to an empty list. */
const optionsOf = (rows: readonly AdminResident[], of: (row: AdminResident) => string, label: (value: string) => string) =>
  [...new Set(rows.map(of).filter(Boolean))].sort().map((value) => ({ label: label(value), value }));

/** The web's residents export, column for column (`hostel-admin-residents-page.tsx`). */
const residentsCsv = (rows: readonly AdminResident[]) =>
  toCsv(
    [
      { key: "name", label: "Name" },
      { key: "phone", label: "Phone" },
      { key: "email", label: "Email" },
      { key: "roomType", label: "Room type" },
      { key: "roomNumber", label: "Room" },
      { key: "residentType", label: "Type" },
      { key: "status", label: "Status" },
      { key: "moveInDate", label: "Check-in" },
      { key: "monthlyFee", label: "Monthly fee" },
    ],
    rows.map((row) => ({ ...row, name: `${row.firstName} ${row.lastName}`.trim() })),
  );

const allKey = () => "all";
const residentId = (resident: { id: string }) => resident.id;

export default function AdminResidentsScreen() {
  return useIsOverall() ? <OverallTabScreen tab="people" /> : <BranchAdminResidentsScreen />;
}
