"use client";

import { formatHostelDateTime, formatHostelTime } from "@hostel/shared/calendar/bs";
import { type FormEvent, useEffect, useState } from "react";

import {
  DataTable,
  InitialsAvatar,
  ListPager,
  PortalPageHeader,
  SearchField,
  SoftBadge,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
  Th,
} from "@/app/_components/portal-dashboard-ui";
import { EmptyState, LoadingRows, Panel } from "@/app/_components/shared-ui";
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
};

const PAGE_SIZE = 12;

const portalHref = (session: SupportSession) => `/${session.hostelSlug}/admin/dashboard`;

function statusTone(status: string) {
  if (status === "PUBLISHED" || status === "APPROVED") return "green" as const;
  if (status === "SUSPENDED" || status === "REJECTED") return "rose" as const;
  return "amber" as const;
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
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState<Hostel | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  // A session belongs to the login that typed the PIN, and the list does not say
  // whose it is: only the ones opened on this page get "Open" without a PIN.
  // After a reload the PIN is asked again and the server hands back the live one.
  const [mine, setMine] = useState<string[]>([]);

  // Debounced, so typing a name is one request, not one per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const hostelsResource = usePortalResource<{
    hostels: Hostel[];
    pagination: { total: number };
  }>(platformEndpoints.hostelList({ page, pageSize: PAGE_SIZE, search }), {
    errorMessage: "Could not load hostels.",
    keepPrevious: true,
  });
  const sessionsResource = usePortalResource<{ sessions: SupportSession[] }>(
    platformEndpoints.supportSessions,
    { errorMessage: "Could not load support sessions." },
  );
  const hostels = hostelsResource.data?.hostels ?? [];
  const sessions = sessionsResource.data?.sessions ?? [];

  async function end(session: SupportSession) {
    setBusy(true);
    setActionMessage("");
    try {
      await browserApi(platformEndpoints.supportSessionEnd(session.id), { method: "POST" });
      setActionMessage(`Support access to ${session.hostelName} ended.`);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Could not end the session.");
    } finally {
      invalidate(platformEndpoints.supportSessions);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      <PortalPageHeader title="Support" />
      <Message value={actionMessage || hostelsResource.message || sessionsResource.message} />

      <Panel title="Hostels">
        <div className="mb-3">
          <SearchField onChange={setQuery} placeholder="Search hostels..." value={query} />
        </div>
        {hostelsResource.state === "loading" ? <LoadingRows /> : null}
        {hostelsResource.state === "error" ? (
          <EmptyState label="Hostels could not be loaded." />
        ) : null}
        {hostelsResource.state === "ready" && hostels.length === 0 ? (
          <EmptyState label="No hostels match." />
        ) : null}
        {hostels.length > 0 ? (
          <>
            <DataTable className="min-w-[720px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <Th>Hostel</Th>
                  <Th>Owner</Th>
                  <Th>Status</Th>
                  <Th align="right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {hostels.map((hostel) => {
                  const live = sessions.find(
                    (row) => row.hostelId === hostel.id && row.isActive && mine.includes(row.id),
                  );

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
                        <p className="text-[11px] text-muted-foreground">{hostel.owner?.phone}</p>
                      </TableCell>
                      <TableCell>
                        <SoftBadge tone={statusTone(hostel.status)}>
                          {hostel.status.replaceAll("_", " ")}
                        </SoftBadge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-2">
                          {live ? (
                            <>
                              <span className="text-[11px] text-muted-foreground">
                                until {formatHostelTime(live.expiresAt)}
                              </span>
                              <Button asChild size="sm">
                                <a href={portalHref(live)} rel="noreferrer" target="_blank">
                                  <ExternalLink className="size-3.5" />
                                  Open
                                </a>
                              </Button>
                              <Button
                                disabled={busy}
                                onClick={() => void end(live)}
                                size="sm"
                                variant="outline"
                              >
                                End
                              </Button>
                            </>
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

      <Panel title="Recent sessions">
        {sessionsResource.state === "loading" ? <LoadingRows /> : null}
        {sessionsResource.state === "error" ? (
          <EmptyState label="Support sessions could not be loaded." />
        ) : null}
        {sessionsResource.state === "ready" && sessions.length === 0 ? (
          <EmptyState label="No support sessions yet." />
        ) : null}
        {sessions.length > 0 ? (
          <DataTable className="min-w-[720px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>Hostel</Th>
                <Th>Opened by</Th>
                <Th>Opened</Th>
                <Th align="right">Changes</Th>
                <Th>Status</Th>
                <Th align="right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((session) => (
                <TableRow key={session.id}>
                  <TableCell className="font-semibold text-foreground">{session.hostelName}</TableCell>
                  <TableCell>{session.adminName}</TableCell>
                  <TableCell>{formatHostelDateTime(session.createdAt)}</TableCell>
                  <TableCell className="text-right">{session.changes}</TableCell>
                  <TableCell>
                    {session.isActive ? (
                      <SoftBadge tone="green">ACTIVE</SoftBadge>
                    ) : (
                      <span className="text-[12px] text-muted-foreground">
                        Ended {formatHostelTime(session.endedAt ?? session.expiresAt)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {session.isActive ? (
                      <div className="flex justify-end">
                        <Button
                          aria-label={`End support access to ${session.hostelName}`}
                          disabled={busy}
                          onClick={() => void end(session)}
                          size="sm"
                          variant="outline"
                        >
                          End
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        ) : null}
      </Panel>

      {asking ? (
        <OpenPortalDialog
          hostel={asking}
          key={asking.id}
          onClose={() => setAsking(null)}
          onOpened={(session) => {
            setMine((ids) => [...ids, session.id]);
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
  hostel: Hostel;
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
