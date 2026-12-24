"use client";

import { formatHostelDate, formatHostelDateTime, formatHostelTime } from "@hostel/shared/calendar/bs";
import {
  SUPPORT_FILTERS,
  type SupportFilter,
  supportStage,
} from "@hostel/shared/constants/support";
import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import {
  DataTable,
  InitialsAvatar,
  ListPager,
  PortalPageHeader,
  SearchField,
  SoftBadge,
  TabBar,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
  Th,
} from "@/app/_components/portal-dashboard-ui";
import { titleCase } from "@/app/_components/daily-portal-ui";
import { EmptyState, LoadingRows, Panel } from "@/app/_components/shared-ui";
import { FilterButton, FilterChoice } from "@/components/filter-panel";
import { ExternalLink } from "@/components/icons";
import { PinSetupDialog } from "@/components/pin-setup-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiRequestError, browserApi } from "@/lib/browser-api";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { Role } from "@/lib/roles";
import {
  type ClosedSince,
  closedPortals,
  expectSupportTab,
  forgetSupportTab,
  openSupportTabs,
} from "@/lib/support-tab";
import { type Hostel, Message } from "./core-portal-shared";

type SupportSession = {
  adminName: string;
  changes: number;
  createdAt: string;
  endedAt: string | null;
  expiresAt: string;
  hostelId: string;
  hostelName: string;
  hostelSlug: string;
  id: string;
  isActive: boolean;
  /** Opened by this very login: its portal opens again without the PIN. */
  isMine?: boolean;
};

const PAGE_SIZE = 12;
const PAST_PAGE_SIZE = 10;
/** How often the open portals are looked at. */
const WATCH_MS = 3_000;

const portalHref = (session: SupportSession) => `/${session.hostelSlug}/admin/dashboard`;

/** A plan suspension runs beside the listing's own status, so it is read first. */
function standing(hostel: Hostel) {
  if (hostel.suspension) {
    return hostel.suspension.stage === "SUSPENDED"
      ? { label: "SUSPENDED", tone: "rose" as const }
      : { label: "SUSPENDING", tone: "amber" as const };
  }
  const tone =
    hostel.status === "PUBLISHED" || hostel.status === "APPROVED"
      ? ("green" as const)
      : hostel.status === "SUSPENDED" || hostel.status === "REJECTED"
        ? ("rose" as const)
        : ("amber" as const);
  return { label: hostel.status.replaceAll("_", " "), tone };
}

/** Beds taken out of all beds, and when its own admin last came in. */
function beds(hostel: Hostel) {
  const { totalBeds = 0, vacantBeds = 0 } = hostel.capacitySummary ?? {};
  return totalBeds > 0 ? `${Math.max(0, totalBeds - vacantBeds)} / ${totalBeds}` : "—";
}

function adminLastIn(hostel: Hostel) {
  const at = hostel.portals?.find((portal) => portal.role === Role.HOSTEL_ADMIN)?.lastOpenedAt;
  return at ? formatHostelDate(at) : "Never";
}

/**
 * Support: open any hostel's own portal in a new tab, as its admin, for one
 * hour. The PIN is the superadmin's own; the server logs every change and tells
 * the hostel (server/internal/modules/support).
 */
export function PlatformSupportPageContent() {
  const invalidate = useInvalidateResources();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SupportFilter>("live");
  const [city, setCity] = useState("");
  const [page, setPage] = useState(1);
  const [pastPage, setPastPage] = useState(1);
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const closedSince = useRef<ClosedSince>(new Map());

  // Debounced, so typing a name is one request, not one per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const hostelsResource = usePortalResource<{
    cities?: string[];
    counts?: Partial<Record<SupportFilter, number>>;
    hostels: Hostel[];
    pagination: { total: number };
  }>(
    platformEndpoints.hostelList({
      city,
      page,
      pageSize: PAGE_SIZE,
      search,
      stage: supportStage(filter),
    }),
    { errorMessage: "Could not load hostels.", keepPrevious: true },
  );
  const sessionsResource = usePortalResource<{ sessions: SupportSession[] }>(
    platformEndpoints.supportSessions,
    { errorMessage: "Could not load support sessions." },
  );
  const hostels = hostelsResource.data?.hostels ?? [];
  const cities = hostelsResource.data?.cities ?? [];
  const sessions = sessionsResource.data?.sessions ?? [];
  // By the clock too: an hour that ran out while this page sat open is over.
  const open = sessions.filter((row) => row.isActive && Date.parse(row.expiresAt) > now);
  const past = sessions.filter((row) => !open.includes(row));
  const pastRows = past.slice((pastPage - 1) * PAST_PAGE_SIZE, pastPage * PAST_PAGE_SIZE);

  async function end(session: SupportSession, message: string) {
    try {
      await browserApi(platformEndpoints.supportSessionEnd(session.id), { method: "POST" });
      forgetSupportTab(session.id);
      setActionMessage(message);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Could not end the session.");
    } finally {
      invalidate(platformEndpoints.supportSessions);
    }
  }

  async function endByHand(session: SupportSession) {
    setBusy(true);
    setActionMessage("");
    await end(session, `Support access to ${session.hostelName} ended.`);
    setBusy(false);
  }

  /*
   * A portal tab closed without "End" is over as well. Only this login's own
   * are judged: another device's tabs are not in this browser.
   * ponytail: works while this page is open; otherwise the hour ends it.
   */
  const watchPortals = useEffectEvent(async () => {
    const mine = open.filter((row) => row.isMine);
    const ids = mine.map((row) => row.id);
    const tabs = await openSupportTabs(ids);
    if (!tabs) return;

    // Just gone: the portal's own "End session" may be why.
    if (ids.some((id) => !tabs.has(id) && !closedSince.current.has(id))) {
      invalidate(platformEndpoints.supportSessions);
    }
    for (const id of closedPortals(closedSince.current, ids, tabs)) {
      const session = mine.find((row) => row.id === id);
      closedSince.current.delete(id);
      if (session) {
        void end(session, `The portal of ${session.hostelName} was closed, so support access ended.`);
      }
    }
  });
  const anyOpen = open.length > 0;
  useEffect(() => {
    if (!anyOpen) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      void watchPortals();
    }, WATCH_MS);
    return () => window.clearInterval(timer);
  }, [anyOpen]);

  // Back on this tab: whatever was opened or ended elsewhere meanwhile.
  const refreshSessions = sessionsResource.refresh;
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      refreshSessions();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [refreshSessions]);

  function show(next: SupportFilter) {
    setFilter(next);
    setPage(1);
  }

  const openLink = (session: SupportSession) => (
    <Button asChild size="sm">
      <a
        href={portalHref(session)}
        onClick={() => expectSupportTab(closedSince.current, session.id)}
        rel="noreferrer"
        target="_blank"
      >
        <ExternalLink className="size-3.5" />
        Open
      </a>
    </Button>
  );

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      <PortalPageHeader title="Support" />
      <Message value={actionMessage || hostelsResource.message || sessionsResource.message} />

      {open.length > 0 ? (
        <Panel title={`Open now (${open.length})`}>
          <DataTable className="min-w-[720px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>Hostel</Th>
                <Th>Opened by</Th>
                <Th>Opened</Th>
                <Th>Time left</Th>
                <Th align="right">Changes</Th>
                <Th align="right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {open.map((session) => (
                <TableRow key={session.id}>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <InitialsAvatar name={session.hostelName} size="sm" tone="team" />
                      <p className="truncate text-[13.5px] font-semibold text-foreground">
                        {session.hostelName}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <p className="text-[12.5px] text-foreground">{session.adminName}</p>
                    {session.isMine ? null : (
                      <p className="text-[11px] text-muted-foreground">On another device</p>
                    )}
                  </TableCell>
                  <TableCell>{formatHostelTime(session.createdAt)}</TableCell>
                  <TableCell>
                    <p className="font-semibold tabular-nums text-foreground">
                      {Math.max(1, Math.ceil((Date.parse(session.expiresAt) - now) / 60_000))} min
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      until {formatHostelTime(session.expiresAt)}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{session.changes}</TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-2">
                      {session.isMine ? openLink(session) : null}
                      <Button
                        aria-label={`End support access to ${session.hostelName}`}
                        disabled={busy}
                        onClick={() => void endByHand(session)}
                        size="sm"
                        variant="outline"
                      >
                        End
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        </Panel>
      ) : null}

      <Panel title="Hostels">
        <TabBar
          className="mb-3"
          onChange={(key) => show(key as SupportFilter)}
          tabs={SUPPORT_FILTERS.map((item) => ({
            ...item,
            count: hostelsResource.data?.counts?.[item.key],
          }))}
          value={filter}
        />
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchField onChange={setQuery} placeholder="Search hostels..." value={query} />
          <FilterButton
            active={city ? 1 : 0}
            onClear={() => {
              setCity("");
              setPage(1);
            }}
          >
            <FilterChoice
              label="City"
              onChange={(next) => {
                setCity(next);
                setPage(1);
              }}
              options={[
                { label: "All", value: "" },
                ...cities.map((name) => ({ label: name, value: name })),
              ]}
              value={city}
            />
          </FilterButton>
        </div>
        {hostelsResource.state === "loading" ? <LoadingRows /> : null}
        {hostelsResource.state === "error" ? (
          <EmptyState label="Hostels could not be loaded." />
        ) : null}
        {hostelsResource.state === "ready" && hostels.length === 0 ? (
          <EmptyState
            action={
              filter !== "all" && (search || city) ? (
                <Button onClick={() => show("all")} size="sm" variant="outline">
                  Search all hostels
                </Button>
              ) : null
            }
            label={search || city ? "No hostels match." : "No hostels here."}
          />
        ) : null}
        {hostels.length > 0 ? (
          <>
            <DataTable className="min-w-[860px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <Th>Hostel</Th>
                  <Th>Owner</Th>
                  <Th>Beds taken</Th>
                  <Th>Admin last in</Th>
                  <Th>Status</Th>
                  <Th align="right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {hostels.map((hostel) => {
                  const live = open.find((row) => row.hostelId === hostel.id && row.isMine);
                  const status = standing(hostel);

                  return (
                    <TableRow key={hostel.id}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <InitialsAvatar name={hostel.name} size="sm" tone="team" />
                          <div className="min-w-0">
                            <p className="truncate text-[13.5px] font-semibold text-foreground">
                              {hostel.name}
                            </p>
                            <p className="truncate text-[12px] text-muted-foreground">
                              {[
                                hostel.location.area,
                                hostel.location.city,
                                hostel.branchOf ? `Branch of ${hostel.branchOf.name}` : "",
                              ]
                                .filter(Boolean)
                                .join(", ")}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <p className="text-[12.5px] text-foreground">{hostel.owner?.name || "—"}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {[hostel.owner?.phone, hostel.owner?.email].filter(Boolean).join(" · ")}
                        </p>
                      </TableCell>
                      <TableCell className="tabular-nums">{beds(hostel)}</TableCell>
                      <TableCell>{adminLastIn(hostel)}</TableCell>
                      <TableCell>
                        <SoftBadge tone={status.tone}>{status.label}</SoftBadge>
                        {hostel.suspension?.reason ? (
                          <p
                            className="mt-1 max-w-[180px] truncate text-[11px] text-muted-foreground"
                            title={titleCase(hostel.suspension.reason)}
                          >
                            {titleCase(hostel.suspension.reason)}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end">
                          {live ? (
                            openLink(live)
                          ) : (
                            <Button
                              aria-label={`Open portal of ${hostel.name}`}
                              onClick={() => setAsking(hostel)}
                              size="sm"
                              variant="outline"
                            >
                              <ExternalLink className="size-3.5" />
                              Open portal
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </DataTable>
            <ListPager
              onPageChange={setPage}
              page={page}
              pageSize={PAGE_SIZE}
              total={hostelsResource.data?.pagination.total ?? 0}
              unit="hostels"
            />
          </>
        ) : null}
      </Panel>

      <Panel title="Past sessions">
        {sessionsResource.state === "loading" ? <LoadingRows /> : null}
        {sessionsResource.state === "error" ? (
          <EmptyState label="Support sessions could not be loaded." />
        ) : null}
        {sessionsResource.state === "ready" && past.length === 0 ? (
          <EmptyState label="No past sessions yet." />
        ) : null}
        {past.length > 0 ? (
          <>
            <DataTable className="min-w-[720px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <Th>Hostel</Th>
                  <Th>Opened by</Th>
                  <Th>Opened</Th>
                  <Th>Ended</Th>
                  <Th align="right">Changes</Th>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pastRows.map((session) => (
                  <TableRow key={session.id}>
                    <TableCell className="font-semibold text-foreground">
                      {session.hostelName}
                    </TableCell>
                    <TableCell>{session.adminName}</TableCell>
                    <TableCell>{formatHostelDateTime(session.createdAt)}</TableCell>
                    <TableCell>{formatHostelTime(session.endedAt ?? session.expiresAt)}</TableCell>
                    <TableCell className="text-right tabular-nums">{session.changes}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
            {past.length > PAST_PAGE_SIZE ? (
              <ListPager
                onPageChange={setPastPage}
                page={pastPage}
                pageSize={PAST_PAGE_SIZE}
                total={past.length}
                unit="sessions"
              />
            ) : null}
          </>
        ) : null}
      </Panel>

      {asking ? (
        <OpenPortalDialog
          hostel={asking}
          key={asking.id}
          onClose={() => setAsking(null)}
          onOpened={(session) => {
            expectSupportTab(closedSince.current, session.id);
            invalidate(platformEndpoints.supportSessions);
          }}
        />
      ) : null}
    </div>
  );
}

function OpenPortalDialog({
  hostel,
  onClose,
  onOpened,
}: {
  hostel: { id: string; name: string };
  onClose: () => void;
  onOpened: (session: SupportSession) => void;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsPin, setNeedsPin] = useState(false);
  const [settingPin, setSettingPin] = useState(false);
  /** Set when the browser refused the new tab: the session is open, the click is theirs. */
  const [blocked, setBlocked] = useState<SupportSession | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pin.length !== 4 || busy) return;

    // Now, inside the click: after the request a popup blocker would stop it.
    const tab = window.open("", "_blank");
    setBusy(true);
    setError("");

    try {
      const { session } = await browserApi<{ session: SupportSession }>(
        platformEndpoints.supportSessions,
        { body: JSON.stringify({ hostelId: hostel.id, pin }), method: "POST" },
      );
      onOpened(session);
      if (tab) {
        tab.opener = null;
        tab.location.replace(portalHref(session));
        onClose();
      } else {
        setBlocked(session);
      }
    } catch (caught) {
      tab?.close();
      setPin("");
      setNeedsPin(caught instanceof ApiRequestError && caught.errorCode === "LOCK_PIN_NOT_SET");
      setError(caught instanceof Error ? caught.message : "Could not open the portal.");
    } finally {
      setBusy(false);
    }
  }

  if (settingPin) {
    return (
      <PinSetupDialog
        intro={false}
        onOpenChange={(open) => {
          if (!open) setSettingPin(false);
        }}
        onSaved={() => {
          setNeedsPin(false);
          setError("");
        }}
        open
      />
    );
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      open
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{hostel.name}</DialogTitle>
          <DialogDescription>Opens for 1 hour. The hostel is told.</DialogDescription>
        </DialogHeader>
        {blocked ? (
          <Button asChild>
            <a href={portalHref(blocked)} onClick={onClose} rel="noreferrer" target="_blank">
              <ExternalLink className="size-4" />
              Open portal
            </a>
          </Button>
        ) : (
          <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
            <label className="grid gap-2 text-sm font-semibold text-foreground">
              Your PIN
              <input
                aria-invalid={Boolean(error)}
                // Masked with CSS, not type="password": see confirm-dialog.tsx.
                autoComplete="one-time-code"
                autoFocus
                className="h-12 rounded-xl border border-border bg-background text-center text-xl tracking-[0.6em] outline-none [-webkit-text-security:disc] focus:border-primary"
                data-1p-ignore
                data-bwignore
                data-lpignore="true"
                disabled={busy}
                inputMode="numeric"
                maxLength={4}
                name="support-pin"
                onChange={(event) => {
                  setError("");
                  setPin(event.target.value.replace(/\D/g, "").slice(0, 4));
                }}
                type="text"
                value={pin}
              />
              {error ? (
                <span className="text-xs font-medium text-destructive" role="alert">
                  {error}
                </span>
              ) : null}
            </label>
            <DialogFooter>
              {needsPin ? (
                <Button onClick={() => setSettingPin(true)} type="button" variant="outline">
                  Set a PIN
                </Button>
              ) : null}
              <Button disabled={pin.length !== 4 || busy} type="submit">
                {busy ? "Opening…" : "Open portal"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
