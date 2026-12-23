"use client";

import { bedsLabel, bedsOfType, ROOM_USES, roomTypeLabel } from "@hostel/shared/constants/room-types";
import { Building2, Loader2, Plus, Trash2 } from "@/components/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { formatMoney } from "@/app/_components/shared";
import { Glyph, type GlyphName } from "@/components/glyph";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useResidents } from "@/hooks/use-hostel-admin";
import { workspaceImage } from "@/lib/api-url";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";

import type { RoomConfiguration, SharedSpace } from "./core-portal-shared";

/**
 * Rooms & floors — the design the owner signed off (2026-10-22), same as the
 * app's. Floor-wise: each floor's room count is a stepper, rooms are tiles,
 * and a type in the side rail paints them — click a tile to paint it,
 * shift- or ctrl-click to select several for bulk actions. Not floor-wise: a
 * room count per type. Every change saves at once.
 *
 * Same endpoints as the app's Rooms. Also embedded in Hostel KYC.
 */

type Room = {
  beds: number;
  floor: number;
  free: number;
  id: string;
  number: string;
  residents: { due?: number; id: string; name: string; photo?: string | null; since?: string | null }[];
  roomType: string;
  /** Set = not for residents: what the room is used as (Office room, Kitchen…). */
  usedAs?: string;
};

type Layout = {
  floorNames?: Record<string, string>;
  /** The floors top to bottom as the owner dragged them; absent = number order. */
  floorOrder?: number[];
  pendingRequests: number;
  rooms: Room[];
  roomTypes: string[];
  tracking: boolean;
  unassigned: { id: string; name: string; roomType: string }[];
};

type Place = { floor: number; free?: number; number: string; roomType: string } | null;

type Request = { from: Place; id: string; note: string | null; resident: { id: string; name: string }; to: Place };

const FRESH_MS = 3400;
const BASE = "/api/v1/hostel-admin/rooms";

/** The owner's name for a floor, else "Ground floor", "1st floor", "Basement". */
export function floorName(floor: number, names?: Record<string, string> | null) {
  if (names?.[String(floor)]) return names[String(floor)];
  if (floor === 0) return "Ground floor";
  if (floor < 0) return floor === -1 ? "Basement" : `Basement ${-floor}`;
  const tens = floor % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[floor % 10] ?? "th";
  return `${floor}${suffix} floor`;
}

function place(value: Place, names?: Record<string, string>) {
  return value ? `Room ${value.number} · ${floorName(value.floor, names)}` : "No room";
}

/** Floors top to bottom: the owner's dragged order first, any floor not in it after, by number. */
export function orderFloors(floors: number[], order?: number[] | null) {
  const rank = (floor: number) => {
    const at = order?.indexOf(floor) ?? -1;
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...floors].sort((a, b) => rank(a) - rank(b) || a - b);
}

const byNumber = (a: Room, b: Room) => a.number.localeCompare(b.number, undefined, { numeric: true });

/** The next free room numbers on a floor: 001… on the ground, 101… on the 1st, B101… below. */
export function nextRoomNumbers(floor: number, taken: string[], count: number, onFloor: string[] = []) {
  const used = new Set(taken);
  const numbers: string[] = [];
  // In sequence: after the floor's last numbered room (…102 → 103), keeping its width.
  const last = [...onFloor].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)?.match(/^(.*?)(\d+)$/);

  if (last) {
    for (let n = Number(last[2]) + 1; numbers.length < count && n < Number(last[2]) + 1000; n += 1) {
      const label = `${last[1]}${String(n).padStart(last[2].length, "0")}`;
      if (!used.has(label)) numbers.push(label);
    }
    return numbers;
  }

  for (let n = 1; numbers.length < count && n < 1000; n += 1) {
    const label = floor < 0 ? `B${-floor}${String(n).padStart(2, "0")}` : String(floor * 100 + n).padStart(3, "0");
    if (!used.has(label)) numbers.push(label);
  }

  return numbers;
}

/** "101" + 3 → 101, 102, 103, keeping any letters and the zero padding. */
function renumber(first: string, count: number) {
  const match = /^(.*?)(\d+)$/.exec(first.trim());
  if (!match) return Array.from({ length: count }, (_, at) => `${first.trim()}${at + 1}`);
  const [, prefix, digits] = match;
  return Array.from({ length: count }, (_, at) => `${prefix}${String(Number(digits) + at).padStart(digits.length, "0")}`);
}

const INPUT = "h-10 w-full rounded-xl border border-border bg-background px-3 text-[13.5px] outline-none focus:border-brand-teal";
/** Every control in the selection bar: one height, one radius. */
const BAR_CONTROL = "h-9 !rounded-[0.45rem]";
const LABEL ="grid gap-1 text-[11px] font-semibold text-muted-foreground";

/** A dark-green hand with a white rim, so the cursor shows on white tiles as well as on green. */
const hand = (grabbing: boolean) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 24 24'><path d='${
      grabbing
        ? "M6 11V9a1.5 1.5 0 0 1 3 0V8a1.5 1.5 0 0 1 3 0v.5a1.5 1.5 0 0 1 3 0V10a1.5 1.5 0 0 1 3 0v4.5c0 3-2 5.5-5.5 5.5S7 18 6 15.5z"
        : "M8 13V5.5a1.5 1.5 0 0 1 3 0V11h.5V4a1.5 1.5 0 0 1 3 0v7h.5V5.5a1.5 1.5 0 0 1 3 0V14c0 3.5-2.5 6-6 6-2.5 0-4-1.2-5-3.2L4.5 13.5a1.5 1.5 0 0 1 2.4-1.7z"
    }' fill='#064e2b' stroke='white' stroke-width='1.6' stroke-linejoin='round'/></svg>`,
  )}") 14 14, ${grabbing ? "grabbing" : "grab"}`;

const TIP_DELAY = 500;
const TIP_WIDTH = 256;

function Initial({ name, photo, size = "size-9" }: { name: string; photo?: string | null; size?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-teal/10 text-[12px] font-bold text-brand-teal", size)}>
      {photo && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- small resident avatar
        <img alt="" className="size-full object-cover" onError={() => setFailed(true)} referrerPolicy="no-referrer" src={workspaceImage(photo)} />
      ) : (
        name.trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}

/** The beds of a room as marks: taken ones muted, free ones green. */
function BedMarks({ room }: { room: Room }) {
  const taken = room.beds - room.free;
  return (
    <span className="flex flex-wrap gap-1.5">
      {Array.from({ length: room.beds }, (_, at) => (
        <span className={cn("flex size-8 items-center justify-center rounded-lg", at < taken || room.usedAs ? "bg-muted text-muted-foreground" : "bg-brand-teal/10 text-brand-teal")} key={at}>
          <Glyph className="size-4" name="bed" variant={at < taken ? "solid" : "line"} />
        </span>
      ))}
    </span>
  );
}

/** Minimal read-only peek at a room, shown beside its tile after the pointer rests on it. */
function RoomTip({ names, open, rect, room }: { names?: Record<string, string>; open: boolean; rect: DOMRect; room: Room }) {
  const right = rect.right + 10 + TIP_WIDTH <= window.innerWidth;
  const left = right ? rect.right + 10 : Math.max(8, rect.left - 10 - TIP_WIDTH);
  const top = Math.min(Math.max(8, rect.top + rect.height / 2 - 80), window.innerHeight - 300);
  const free = room.usedAs ? `Not for residents · ${room.usedAs}` : room.free > 0 ? `${room.free} of ${room.beds} free` : "Full";
  return createPortal(
    <div
      className={cn(
        "pointer-events-none fixed z-50 grid gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg transition duration-150",
        open ? "translate-x-0 opacity-100 ease-out" : cn("opacity-0 ease-in", right ? "-translate-x-1" : "translate-x-1"),
      )}
      style={{ left, top, width: TIP_WIDTH }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-heading text-[15px] font-bold leading-tight">Room {room.number}</p>
          <p className="truncate text-[12px] text-muted-foreground">{roomTypeLabel(room.roomType)}</p>
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted-foreground">{floorName(room.floor, names)}</span>
      </div>
      <div className="grid gap-1.5 border-t border-border pt-2.5">
        <BedMarks room={room} />
        <p className={cn("text-[12px] font-semibold", room.usedAs ? "text-muted-foreground" : room.free > 0 ? "text-brand-teal" : "text-destructive")}>{free}</p>
      </div>
      {room.residents.length ? (
        <ul className="grid gap-1.5 border-t border-border pt-2.5">
          {room.residents.slice(0, 4).map((person) => (
            <li className="flex items-center gap-2 text-[12.5px] font-medium" key={person.id}>
              <Initial name={person.name} photo={person.photo} size="size-6" />
              <span className="min-w-0 flex-1 truncate">{person.name}</span>
              {person.due ? <span className="shrink-0 text-[11px] font-semibold text-warning">{formatMoney(person.due)}</span> : null}
            </li>
          ))}
          {room.residents.length > 4 ? <li className="text-[11.5px] text-muted-foreground">+{room.residents.length - 4} more</li> : null}
        </ul>
      ) : (
        <p className="border-t border-border pt-2.5 text-[12px] text-muted-foreground">Nobody lives here yet.</p>
      )}
    </div>,
    document.body,
  );
}

/** − n +, saving once the count settles. */
function Stepper({ disabled, label, onChange, value }: { disabled?: boolean; label: string; onChange: (next: number) => void; value: number }) {
  return (
    <div className="inline-flex h-9 items-center rounded-xl border border-border bg-card">
      <button aria-label={`Fewer ${label}`} className="flex h-full w-9 items-center justify-center disabled:opacity-30" disabled={disabled || value <= 0} onClick={() => onChange(value - 1)} type="button">
        <Glyph className="size-4" name="remove" />
      </button>
      <input
        aria-label={label}
        className="h-full w-10 border-x border-border bg-transparent text-center text-sm font-semibold tabular-nums outline-none"
        disabled={disabled}
        inputMode="numeric"
        onChange={(event) => onChange(Math.min(999, Number(event.target.value.replace(/\D/g, "")) || 0))}
        value={value}
      />
      <button aria-label={`More ${label}`} className="flex h-full w-9 items-center justify-center disabled:opacity-30" disabled={disabled} onClick={() => onChange(value + 1)} type="button">
        <Glyph className="size-4" name="add" />
      </button>
    </div>
  );
}

/**
 * A count that waits for the clicks to stop, then `apply`s once.
 *
 * Two things the first version got wrong, both visible as a count jumping
 * 5 → 4 → 5:
 *  - it cleared the shown target the moment the save *started*, so the stepper
 *    fell back to the old server count until the reply landed. The target now
 *    stays on screen until every save has finished and the data has refreshed.
 *  - the stepper was locked while saving, so clicks during a save were lost or
 *    raced it. Clicks are now always taken; saves run one after another, each
 *    reading the freshest layout.
 */
function useSettled<K extends string | number>(
  apply: (key: K, value: number) => Promise<unknown>,
  /** Whether the data on screen has already caught up with this target. */
  matches: (key: K, value: number) => boolean,
) {
  const [targets, setTargets] = useState<Partial<Record<K, number>>>({});
  const [idle, setIdle] = useState(false);
  const latest = useRef(apply);
  const queued = useRef<Partial<Record<K, number>>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const outstanding = useRef(0);

  useEffect(() => {
    latest.current = apply;
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  const flush = () => {
    const batch = queued.current;
    queued.current = {};
    outstanding.current += 1;
    chain.current = chain.current
      .then(async () => {
        // One tick, so the layout the previous save refreshed has rendered before it is read.
        await new Promise((resolve) => setTimeout(resolve));
        for (const [key, value] of Object.entries(batch) as [K, number][]) await latest.current(key, value);
      })
      .catch(() => undefined)
      .finally(() => {
        outstanding.current -= 1;
        if (outstanding.current === 0 && Object.keys(queued.current).length === 0) setIdle(true);
      });
  };

  const set = (key: K, value: number) => {
    setTargets((current) => ({ ...current, [key]: value }));
    setIdle(false);
    queued.current[key] = value;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 250);
  };

  // The saves are done, but the refreshed data can land a beat later: let go of the
  // targets only once the screen's own data agrees (or, if a save failed, after a moment),
  // so the count never dips back to the old number in between.
  useEffect(() => {
    if (!idle) return;
    const entries = Object.entries(targets) as [K, number][];
    const release = () => {
      setTargets({});
      setIdle(false);
    };

    if (entries.every(([key, value]) => matches(key, value))) {
      release();
      return;
    }

    const timer = setTimeout(release, 1500);
    return () => clearTimeout(timer);
  });

  return [targets, set] as const;
}

/**
 * Removing a floor that people live on: each of them is given a free bed of the
 * same room type on another floor (pre-filled, changeable) before the floor goes.
 */
function RemoveFloorDialog({
  busy,
  floor,
  names,
  onClose,
  onConfirm,
  rooms,
}: {
  busy: boolean;
  floor: number;
  names?: Record<string, string>;
  onClose: () => void;
  onConfirm: (moves: { residentId: string; roomId: string }[]) => void;
  rooms: Room[];
}) {
  const floorRooms = rooms.filter((room) => room.floor === floor);
  const leaving = floorRooms.flatMap((room) => room.residents.map((person) => ({ person, room })));
  const targets = rooms.filter((room) => room.floor !== floor);
  const [picks, setPicks] = useState<Record<string, string>>(() => {
    const left = new Map(targets.map((room) => [room.id, room.free]));
    const first: Record<string, string> = {};

    for (const { person, room } of leaving) {
      const target = targets.find((item) => item.roomType === room.roomType && (left.get(item.id) ?? 0) > 0);
      if (!target) continue;
      first[person.id] = target.id;
      left.set(target.id, (left.get(target.id) ?? 0) - 1);
    }

    return first;
  });
  const claimed = (roomId: string, except: string) => Object.entries(picks).filter(([id, picked]) => picked === roomId && id !== except).length;
  const ready = leaving.every(({ person }) => picks[person.id]);

  return (
    <Dialog onOpenChange={(open) => (open || busy ? null : onClose())} open>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Move residents off {floorName(floor, names)}</DialogTitle>
          <DialogDescription>
            {leaving.length} {leaving.length === 1 ? "person lives" : "people live"} in the {floorRooms.length} {floorRooms.length === 1 ? "room" : "rooms"} here. Each needs a bed of the same room type on another floor. Once they are moved, the floor and its rooms are removed.
          </DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[58vh] gap-3 overflow-y-auto pr-1">
          {leaving.map(({ person, room }) => {
            const options = targets
              .filter((item) => item.roomType === room.roomType && item.free - claimed(item.id, person.id) > 0)
              .sort((a, b) => a.floor - b.floor || byNumber(a, b));

            return (
              <div className="grid gap-3 rounded-2xl border border-border/70 bg-muted/20 p-3.5" key={person.id}>
                <div className="flex items-center gap-3">
                  <Initial name={person.name} photo={person.photo} size="size-11" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] font-semibold text-foreground">{person.name}</p>
                    <p className="truncate text-[12px] text-muted-foreground">
                      Leaving Room {room.number} · {roomTypeLabel(room.roomType)}
                      {person.since ? ` · since ${new Date(person.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}
                    </p>
                  </div>
                  {person.due ? <span className="shrink-0 rounded-full bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning">{formatMoney(person.due)} due</span> : null}
                </div>
                {options.length ? (
                  <div className="grid gap-1.5">
                    <p className="text-[11px] font-semibold text-muted-foreground">Move to · {options.length} {options.length === 1 ? "room has" : "rooms have"} a free bed</p>
                    <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto p-0.5" role="radiogroup">
                      {options.map((item) => {
                        const on = picks[person.id] === item.id;
                        const left = item.free - claimed(item.id, person.id);

                        return (
                          <button
                            aria-checked={on}
                            className={cn(
                              "relative grid gap-1 rounded-xl border-2 bg-card px-3 py-2 text-left transition hover:border-brand-teal",
                              on ? "border-brand-teal bg-brand-teal/10" : "border-border",
                            )}
                            key={item.id}
                            onClick={() => setPicks((current) => ({ ...current, [person.id]: item.id }))}
                            role="radio"
                            type="button"
                          >
                            <span className="font-heading text-[15px] font-bold leading-tight text-foreground">Room {item.number}</span>
                            <span className="text-[11.5px] text-muted-foreground">{floorName(item.floor, names)}</span>
                            <span className="flex items-center gap-1">
                              {Array.from({ length: item.beds }, (_, at) => (
                                <Glyph className={cn("size-3.5", at < item.beds - left ? "text-muted-foreground/50" : "text-brand-teal")} key={at} name="bed" variant={at < item.beds - left ? "solid" : "line"} />
                              ))}
                              <span className="ml-1 text-[11px] font-semibold text-brand-teal">{left} free</span>
                            </span>
                            {on ? <Glyph className="absolute right-2 top-2 size-4 text-brand-teal" name="checkmark-circle" variant="solid" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="rounded-xl bg-destructive/10 px-3 py-2 text-[12.5px] font-semibold text-destructive">
                    No free {roomTypeLabel(room.roomType)} bed on another floor. Free one up first, or add a room of this type on another floor.
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <p className="text-[12.5px] text-muted-foreground">
            {leaving.filter(({ person }) => picks[person.id]).length} of {leaving.length} placed
          </p>
          <div className="flex gap-2">
          <Button disabled={busy} onClick={onClose} type="button" variant="outline">Cancel</Button>
          <Button
            disabled={busy || !ready}
            onClick={() => onConfirm(leaving.map(({ person }) => ({ residentId: person.id, roomId: picks[person.id] })))}
            type="button"
            variant="destructive"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            Move and remove floor
          </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FloorsPanel() {
  const layout = usePortalResource<Layout>(BASE);
  const requests = usePortalResource<{ requests: Request[] }>(`${BASE}/requests`);
  const profile = usePortalResource<{ hostel: { roomConfigurations: RoomConfiguration[]; sharedSpaces?: SharedSpace[] } }>(hostelAdminEndpoints.profile);
  const invalidate = useInvalidateResources();
  const { confirm, confirmDialog } = useConfirm();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [paint, setPaint] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<number[]>([]);
  const [editing, setEditing] = useState<Room | null>(null);
  const [bulkType, setBulkType] = useState("");
  const [bulkFirst, setBulkFirst] = useState("");
  const [tip, setTip] = useState<{ open: boolean; rect: DOMRect; roomId: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [leavingFloor, setLeavingFloor] = useState<number | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [pendingOrder, setPendingOrder] = useState<{ floor: number; ids: string[] } | null>(null);
  // Dragging a whole floor: every card folds to its header while it is held, so the drop target is short.
  const [floorDrag, setFloorDrag] = useState<number | null>(null);
  const [floorOver, setFloorOver] = useState<{ before: boolean; floor: number } | null>(null);
  const [pendingFloors, setPendingFloors] = useState<number[] | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [usedAs, setUsedAs] = useState("");
  const tipTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Room numbers that just appeared: their tile plays a green fade-in for FRESH_MS, then looks like any other.
  const [fresh, setFresh] = useState<string[]>([]);
  const seenNumbers = useRef<string[] | null>(null);
  const markFresh = (numbers: string[]) => {
    if (!numbers.length) return;
    setFresh((current) => [...new Set([...current, ...numbers])]);
    setTimeout(() => setFresh((current) => current.filter((number) => !numbers.includes(number))), FRESH_MS);
  };

  // Only the timers run while the pointer travels across tiles; state changes once it rests.
  const peek = (roomId: string, target: HTMLElement) => {
    clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => {
      const rect = target.getBoundingClientRect();
      setTip({ open: false, rect, roomId });
      requestAnimationFrame(() => requestAnimationFrame(() => setTip((current) => (current ? { ...current, open: true } : current))));
    }, TIP_DELAY);
  };
  const unpeek = () => {
    clearTimeout(tipTimer.current);
    setTip((current) => (current?.open ? { ...current, open: false } : null));
    tipTimer.current = setTimeout(() => setTip(null), 160);
  };
  useEffect(() => () => clearTimeout(tipTimer.current), []);

  // Faces come from the Residents tab's cached roster (same account picture it draws), not a new lookup per room.
  const roster = useResidents();
  const faces = useMemo(() => {
    const map = new Map<string, string>();
    for (const resident of roster.data?.residents ?? []) if (resident.account?.image) map.set(resident.id, resident.account.image);
    return map;
  }, [roster.data]);
  const roomRows = layout.data?.rooms;
  const rooms = useMemo(
    () => (roomRows ?? []).map((room) => ({ ...room, residents: room.residents.map((person) => ({ ...person, photo: faces.get(person.id) ?? person.photo })) })),
    [roomRows, faces],
  );

  /** `true` when the work went through, so a form knows to close. */
  const run = async (work: () => Promise<unknown>, done = "") => {
    setBusy(true);
    setMessage("");
    try {
      await work();
      setMessage(done);
      // Room counts per type follow the rooms, so the room types refresh too.
      invalidate(hostelAdminEndpoints.profile);
      await Promise.all([layout.refreshAsync(), requests.refreshAsync(), profile.refreshAsync()]);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That did not work.");
      await layout.refreshAsync();
      return false;
    } finally {
      setBusy(false);
    }
  };

  // A room that turns up without a ghost (another action, another tab's change) gets the same welcome.
  useEffect(() => {
    const numbers = rooms.map((room) => room.number);
    const before = seenNumbers.current;
    seenNumbers.current = numbers;
    if (before && layout.data) markFresh(numbers.filter((number) => !before.includes(number)));
  }, [rooms, layout.data]);

  const data = layout.data;
  const configs = profile.data?.hostel.roomConfigurations ?? [];
  // The owner's bed count and bed name for a type, before any guess from its name.
  const typeOf = (roomType: string) => configs.find((config) => config.roomType === roomType) ?? { roomType };
  /** A gym or hall: placed like a room, but with no beds and nobody in it. */
  const spaces = (profile.data?.hostel.sharedSpaces ?? []).map((space) => space.name);
  const bedsIn = (roomType: string) => (spaces.includes(roomType) ? 1 : bedsOfType(typeOf(roomType)));
  const beds = (roomType: string) => (spaces.includes(roomType) ? "No beds" : bedsLabel(typeOf(roomType)));
  const taken = rooms.map((room) => room.number);
  const types = [...(data?.roomTypes ?? []), ...spaces];
  const typeFor = (onFloor: Room[]) =>
    paint ?? onFloor.filter((room) => !spaces.includes(room.roomType)).sort((a, b) => onFloor.filter((room) => room.roomType === b.roomType).length - onFloor.filter((room) => room.roomType === a.roomType).length)[0]?.roomType ?? types[0];

  const [floorTargets, setFloorTarget] = useSettled<number>((key, target) => {
    // Object keys come back as strings; "0" never equals floor 0, which made every add look like a whole new floor.
    const floor = Number(key);
    const onFloor = rooms.filter((room) => room.floor === floor).sort(byNumber);
    if (target === onFloor.length) return Promise.resolve();
    return run(async () => {
      if (target > onFloor.length) {
        const roomType = typeFor(onFloor);
        await browserApi(BASE, {
          body: JSON.stringify({ beds: bedsIn(roomType), floor, numbers: nextRoomNumbers(floor, taken, target - onFloor.length, onFloor.map((room) => room.number)), roomType }),
          method: "POST",
        });
        return;
      }
      await Promise.all(onFloor.slice(target).map((room) => browserApi(`${BASE}/${room.id}`, { method: "DELETE" })));
    });
  }, (key, value) => rooms.filter((room) => room.floor === Number(key)).length === value);

  const [typeTargets, setTypeTarget] = useSettled<string>((roomType, count) => {
    if (configs.find((config) => config.roomType === roomType)?.rooms === count) return Promise.resolve();
    return run(() =>
      browserApi(hostelAdminEndpoints.profile, {
        body: JSON.stringify({
          roomConfigurations: configs.map((config) => {
            if (config.roomType !== roomType) return config;
            const bedsPerRoom = bedsOfType(config);
            // Beds already taken stay taken; the rest are free.
            const used = Math.max(0, config.rooms * config.bedsPerRoom - config.vacantBeds);
            return { ...config, bedsPerRoom, rooms: count, vacantBeds: Math.max(0, count * bedsPerRoom - used) };
          }),
        }),
        method: "PATCH",
      }),
    );
  }, (roomType, count) => configs.find((config) => config.roomType === roomType)?.rooms === count);

  if (!data) {
    return (
      <section className="rounded-2xl border border-border/70 bg-card p-4 text-[13.5px] text-muted-foreground">
        {layout.state === "error" ? "Rooms could not be loaded." : "Loading floors…"}
      </section>
    );
  }

  const floors = orderFloors([...new Set(rooms.map((room) => room.floor))], pendingFloors ?? data.floorOrder);
  const names = data.floorNames;
  const nameOf = (floor: number) => floorName(floor, names);
  const pending = requests.data?.requests ?? [];
  // An office, kitchen or other room not for residents is no resident bed.
  const residentRooms = rooms.filter((room) => !room.usedAs);
  const totals = data.tracking
    ? { beds: residentRooms.reduce((sum, room) => sum + room.beds, 0), free: residentRooms.reduce((sum, room) => sum + room.free, 0), rooms: residentRooms.length }
    : {
        beds: configs.reduce((sum, config) => sum + config.rooms * bedsOfType(config), 0),
        free: configs.reduce((sum, config) => sum + config.vacantBeds, 0),
        rooms: configs.reduce((sum, config) => sum + config.rooms, 0),
      };
  const chosen = rooms.filter((room) => selected.includes(room.id)).sort(byNumber);

  const setMode = (floorWise: boolean) =>
    floorWise !== data.tracking && void run(() => browserApi(`${BASE}/tracking`, { body: JSON.stringify({ enabled: floorWise }), method: "PUT" }));

  const topFloor = floors.length ? Math.max(...floors) : undefined;
  const nextFloor = topFloor === undefined ? 0 : topFloor + 1;

  const addFloor = (floor: number) => {
    // A new floor copies its neighbour (the one above for a late ground floor); the first starts with one room.
    const beside = [...floors].sort((a, b) => a - b).find((value) => value > floor) ?? topFloor;
    const plan = beside === undefined ? [paint ?? types[0]] : rooms.filter((room) => room.floor === beside).sort(byNumber).map((room) => room.roomType);
    const numbers = nextRoomNumbers(floor, taken, plan.length);
    void run(async () => {
      for (const roomType of [...new Set(plan)]) {
        await browserApi(BASE, {
          body: JSON.stringify({ beds: bedsIn(roomType), floor, numbers: numbers.filter((_, at) => plan[at] === roomType), roomType }),
          method: "POST",
        });
      }
    }, `${nameOf(floor)} added.`);
  };

  /** An empty floor goes after one confirm; a lived-in one opens the move dialog first. */
  const removeFloor = async (floor: number) => {
    const onFloor = rooms.filter((room) => room.floor === floor);

    if (onFloor.some((room) => room.residents.length > 0)) {
      setLeavingFloor(floor);
      return;
    }

    const ok = await confirm({
      actionLabel: "Remove floor",
      description: `Its ${onFloor.length} empty ${onFloor.length === 1 ? "room is" : "rooms are"} removed with it.`,
      title: `Remove ${nameOf(floor)}?`,
      tone: "destructive",
    });

    if (ok) await run(() => Promise.all(onFloor.map((room) => browserApi(`${BASE}/${room.id}`, { method: "DELETE" }))), `${nameOf(floor)} removed.`);
  };

  const moveAndRemoveFloor = async (floor: number, moves: { residentId: string; roomId: string }[]) => {
    const done = await run(async () => {
      // One at a time: each move reads the room's free beds as the one before left them.
      for (const move of moves) {
        await browserApi(`/api/v1/hostel-admin/residents/${move.residentId}/room`, { body: JSON.stringify({ roomId: move.roomId }), method: "PUT" });
      }
      await Promise.all(rooms.filter((room) => room.floor === floor).map((room) => browserApi(`${BASE}/${room.id}`, { method: "DELETE" })));
    }, `${nameOf(floor)} removed.`);

    if (done) setLeavingFloor(null);
  };

  /** Saves the floors in a new order; the list shows it at once, before the save returns. */
  const saveFloorOrder = (order: number[]) => {
    setPendingFloors(order);
    void run(() => browserApi(`${BASE}/floor-order`, { body: JSON.stringify({ floors: order }), method: "PUT" })).then(() => setPendingFloors(null));
  };

  const dropFloor = (target: number, before: boolean) => {
    const from = floorDrag;
    setFloorDrag(null);
    setFloorOver(null);
    if (from === null || from === target) return;
    const order = floors.filter((floor) => floor !== from);
    order.splice(order.indexOf(target) + (before ? 0 : 1), 0, from);
    if (order.join() !== floors.join()) saveFloorOrder(order);
  };

  /** The keyboard's way to reorder: arrow up / down on a floor's handle. */
  const nudgeFloor = (floor: number, step: -1 | 1) => {
    const at = floors.indexOf(floor);
    const to = at + step;
    if (to < 0 || to >= floors.length) return;
    const order = [...floors];
    [order[at], order[to]] = [order[to], order[at]];
    saveFloorOrder(order);
  };

  /** An empty name, or the ordinal itself, gives the floor its ordinal back. */
  const renameFloor = (floor: number, value: string) => {
    setRenaming(null);
    const name = value.trim() === floorName(floor) ? "" : value.trim();
    if (name === (names?.[String(floor)] ?? "")) return;
    void run(() => browserApi(`${BASE}/floor-names`, { body: JSON.stringify({ floor, name }), method: "PUT" }), name ? `Renamed to ${name}.` : `${floorName(floor)} again.`);
  };

  const retype = (list: Room[], roomType: string) =>
    run(async () => {
      for (const room of list.filter((item) => item.roomType !== roomType)) {
        await browserApi(`${BASE}/${room.id}`, { body: JSON.stringify({ beds: bedsIn(roomType), roomType }), method: "PATCH" });
      }
    });

  const clickTile = (room: Room, event: React.MouseEvent) => {
    if (event.shiftKey || event.ctrlKey || event.metaKey || selected.length) {
      setSelected((current) => (current.includes(room.id) ? current.filter((id) => id !== room.id) : [...current, room.id]));
    } else if (paint) {
      void retype([room], paint);
    } else {
      setUsedAs(room.usedAs ? (ROOM_USES.includes(room.usedAs) ? room.usedAs : "Other") : "");
      setEditing(room);
    }
  };

  /** Moves the dragged room to where `target` sits and saves the floor's order. */
  const dropOn = (target: Room, onFloor: Room[]) => {
    const from = onFloor.find((room) => room.id === dragId);
    setDragId(null);
    setOverId(null);
    if (!from || from.id === target.id || from.floor !== target.floor) return;
    const ids = onFloor.map((room) => room.id).filter((id) => id !== from.id);
    ids.splice(onFloor.findIndex((room) => room.id === target.id), 0, from.id);
    setPendingOrder({ floor: target.floor, ids });
    void run(() => browserApi(`${BASE}/order`, { body: JSON.stringify({ floor: target.floor, ids }), method: "PUT" })).then(() => setPendingOrder(null));
  };

  const removeChosen = async () => {
    const ok = await confirm({ actionLabel: "Remove", description: "Only empty rooms can be removed.", title: `Remove ${chosen.length} ${chosen.length === 1 ? "room" : "rooms"}?`, tone: "destructive" });
    if (!ok) return;
    setRemoving(true);
    const done = await run(() => Promise.all(chosen.map((room) => browserApi(`${BASE}/${room.id}`, { method: "DELETE" }))), `${chosen.length} removed.`);
    setRemoving(false);
    if (done) setSelected([]);
  };

  const renumberChosen = () => {
    const numbers = renumber(bulkFirst || chosen[0]?.number || "", chosen.length);
    void run(async () => {
      // ponytail: two passes so 101↔102 swaps never clash; a failure midway can leave a "~" number to fix by hand.
      for (const room of chosen) await browserApi(`${BASE}/${room.id}`, { body: JSON.stringify({ number: `~${room.number}` }), method: "PATCH" });
      for (const [at, room] of chosen.entries()) await browserApi(`${BASE}/${room.id}`, { body: JSON.stringify({ number: numbers[at] }), method: "PATCH" });
    }, "Renumbered.").then((ok) => ok && setSelected([]));
  };

  return (
    <section className="space-y-4">
      {confirmDialog}

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-full border border-border bg-muted p-1">
          {([true, false] as const).map((floorWise) => (
            <button
              className={cn(
                "rounded-full px-4 py-1.5 text-[13px] font-semibold transition",
                data.tracking === floorWise ? "bg-brand-teal text-white" : "text-muted-foreground hover:text-foreground",
              )}
              disabled={busy}
              key={String(floorWise)}
              onClick={() => setMode(floorWise)}
              type="button"
            >
              {floorWise ? "Floor-wise" : "Not floor-wise"}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-5">
          {([["business", "Rooms", totals.rooms], ["bed", "Beds", totals.beds], ["checkmark-circle", "Free", totals.free]] as [GlyphName, string, number][]).map(([icon, label, value]) => (
            <div className="flex items-center gap-2" key={label}>
              <Glyph className="size-4 text-brand-teal" name={icon} />
              <div className="leading-tight">
                <p className="text-[15px] font-bold tabular-nums text-foreground">{value}</p>
                <p className="text-[11px] text-muted-foreground">{label}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {message ? <p className="text-[13px] text-muted-foreground">{message}</p> : null}

      {pending.length > 0 ? (
        <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-3">
          <p className="text-xs font-semibold text-muted-foreground">Room change requests · {pending.length}</p>
          {pending.map((request) => (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted/50 p-3 text-[13.5px]" key={request.id}>
              <Glyph className="size-4 shrink-0 text-brand-teal" name="swap-horizontal" />
              <div className="mr-auto min-w-0">
                <p className="font-semibold text-foreground">{request.resident.name}</p>
                <p className="truncate text-[12.5px] text-muted-foreground">
                  {place(request.from, data.floorNames)} → {place(request.to, data.floorNames)}
                  {request.note ? ` · “${request.note}”` : ""}
                </p>
              </div>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(
                    () => browserApi(`${BASE}/requests/${request.id}`, { body: JSON.stringify({ action: "decline" }), method: "POST" }),
                    "Declined.",
                  )
                }
                size="sm"
                variant="outline"
              >
                Decline
              </Button>
              <Button
                disabled={busy || !request.to || (request.to.free ?? 0) <= 0}
                onClick={() =>
                  void run(
                    () => browserApi(`${BASE}/requests/${request.id}`, { body: JSON.stringify({ action: "approve" }), method: "POST" }),
                    `${request.resident.name} moved.`,
                  )
                }
                size="sm"
              >
                Confirm
              </Button>
            </div>
          ))}
        </div>
      ) : null}

      {data.tracking && rooms.length > 0 && data.unassigned.length > 0 ? (
        <div className="space-y-2 rounded-2xl border border-warning/30 bg-warning/5 p-3">
          <p className="text-xs font-semibold text-warning">No room yet · {data.unassigned.length}</p>
          {data.unassigned.map((person) => (
            <div className="flex flex-wrap items-center gap-3 text-[13.5px]" key={person.id}>
              <span className="mr-auto font-medium text-foreground">
                {person.name} <span className="text-[12.5px] text-muted-foreground">· {roomTypeLabel(person.roomType)}</span>
              </span>
              <select
                className={cn(INPUT, "w-auto")}
                defaultValue=""
                disabled={busy}
                onChange={(event) =>
                  event.target.value &&
                  void run(
                    () =>
                      browserApi(`/api/v1/hostel-admin/residents/${person.id}/room`, {
                        body: JSON.stringify({ roomId: event.target.value }),
                        method: "PUT",
                      }),
                    `${person.name} has a room.`,
                  )
                }
              >
                <option value="">Pick a room</option>
                {rooms
                  .filter((room) => room.roomType === person.roomType && room.free > 0)
                  .map((room) => (
                    <option key={room.id} value={room.id}>
                      {`Room ${room.number} · ${roomTypeLabel(room.roomType)} · ${nameOf(room.floor)} (${room.free} free)`}
                    </option>
                  ))}
              </select>
            </div>
          ))}
        </div>
      ) : null}

      {types.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-[13.5px] text-muted-foreground">Add a room type first.</p>
      ) : !data.tracking ? (
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
          <table className="w-full text-[13.5px]">
            <thead className="bg-muted/40 text-left text-[11px] font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">Room type</th>
                <th className="px-4 py-2.5">Rooms</th>
                <th className="px-4 py-2.5 text-right">Beds per room</th>
                <th className="px-4 py-2.5 text-right">Total beds</th>
              </tr>
            </thead>
            <tbody>
              {configs.map((config) => {
                const count = typeTargets[config.roomType] ?? config.rooms;
                return (
                  <tr className="border-t border-border/70" key={config.roomType}>
                    <td className="px-4 py-2.5 font-semibold text-foreground">{roomTypeLabel(config.roomType)}</td>
                    <td className="px-4 py-2.5">
                      <Stepper label={`${config.roomType} rooms`} onChange={(next) => setTypeTarget(config.roomType, next)} value={count} />
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{bedsOfType(config)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{count * bedsOfType(config)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="min-w-0 space-y-2 lg:sticky lg:top-4 lg:self-start">
            <p className="text-xs font-semibold text-muted-foreground">Room types</p>
            {/* nowrap at lg: a wrapping column sizes each button to its full name and spills over the floors. */}
            <div className="flex flex-wrap gap-2 lg:flex-col lg:flex-nowrap">
              {types.map((roomType) => {
                const on = paint === roomType;
                return (
                  <button
                    aria-pressed={on}
                    className={cn(
                      "flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition",
                      on ? "border-brand-teal bg-brand-teal text-white" : "border-border bg-card hover:border-brand-teal",
                    )}
                    key={roomType}
                    onClick={() => setPaint(on ? null : roomType)}
                    title={on ? "Click rooms to set this type" : "Pick, then click rooms to paint them"}
                    type="button"
                  >
                    <Glyph className="size-4 shrink-0" name="bed" />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold" title={roomTypeLabel(roomType)}>{roomTypeLabel(roomType)}</span>
                      <span className={cn("block text-[11px]", on ? "text-white/80" : "text-muted-foreground")}>{beds(roomType)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="space-y-3">
            {chosen.length ? (
              <div className="sticky top-2 z-20 grid gap-3 rounded-2xl border border-brand-teal/40 bg-card/95 p-3 shadow-md backdrop-blur lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:items-center">
                <div className="flex items-center gap-2">
                  <Button aria-label="Clear selection" className="size-8 rounded-full" disabled={removing} onClick={() => setSelected([])} size="icon" type="button" variant="ghost">
                    <Glyph className="size-4" name="close" />
                  </Button>
                  <p className="text-sm font-semibold text-foreground">
                    {chosen.length} {chosen.length === 1 ? "room" : "rooms"} selected
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex items-center gap-2">
                    <select aria-label="Set type" className={cn(INPUT, BAR_CONTROL, "min-w-0 flex-1")} onChange={(event) => setBulkType(event.target.value)} value={bulkType || types[0]}>
                      {types.map((type) => (
                        <option key={type} value={type}>{`${roomTypeLabel(type)} (${beds(type)})`}</option>
                      ))}
                    </select>
                    <Button className={BAR_CONTROL} disabled={busy} onClick={() => void retype(chosen, bulkType || types[0]).then((ok) => ok && setSelected([]))} size="sm" type="button">Set type</Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input aria-label="Renumber from" className={cn(INPUT, BAR_CONTROL, "min-w-0 flex-1")} onChange={(event) => setBulkFirst(event.target.value)} placeholder={`Start at ${chosen[0]?.number ?? ""}`} value={bulkFirst} />
                    <Button className={BAR_CONTROL} disabled={busy} onClick={renumberChosen} size="sm" type="button" variant="outline">Renumber</Button>
                  </div>
                </div>
                <Button className={cn(BAR_CONTROL, "text-destructive")} disabled={busy} onClick={() => void removeChosen()} size="sm" type="button" variant="outline">
                  {removing ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                  {removing ? "Removing…" : "Remove"}
                </Button>
              </div>
            ) : null}

            {floors.length === 0 ? (
              <button
                className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border px-4 py-10 text-center transition hover:border-brand-teal"
                disabled={busy}
                onClick={() => addFloor(nextFloor)}
                type="button"
              >
                <span className="flex size-11 items-center justify-center rounded-full bg-brand-teal/10 text-brand-teal">
                  <Building2 className="size-5" />
                </span>
                <span className="text-sm font-semibold text-foreground">No floors added yet</span>
                <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-teal">
                  <Plus className="size-3.5" />
                  Add ground floor
                </span>
              </button>
            ) : null}

            {floors.length && !floors.includes(0) ? (
              <button
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-border py-3 text-[13px] font-semibold text-brand-teal transition hover:border-brand-teal"
                disabled={busy}
                onClick={() => addFloor(0)}
                type="button"
              >
                <Plus className="size-4" />
                Add ground floor
              </button>
            ) : null}

            {floors.map((floor) => {
              // The API sends each floor in the owner's dragged order; a drop shows at once, before the save returns.
              const saved = rooms.filter((room) => room.floor === floor);
              const onFloor = pendingOrder?.floor === floor ? [...saved].sort((a, b) => pendingOrder.ids.indexOf(a.id) - pendingOrder.ids.indexOf(b.id)) : saved;
              // While a floor is held every card folds to its header, so the list is short to drop into.
              const shut = collapsed.includes(floor) || floorDrag !== null;
              const title = nameOf(floor);
              // The stepper's number is the truth the owner just asked for: show it now, before the save returns.
              const goal = floorTargets[floor];
              const shown = goal !== undefined && goal < onFloor.length ? onFloor.slice(0, goal) : onFloor;
              const ghostNumbers = goal !== undefined && goal > onFloor.length ? nextRoomNumbers(floor, taken, Math.min(goal - onFloor.length, 40)) : [];
              const ghostBeds = bedsIn(typeFor(onFloor));
              return (
                <div
                  className={cn("relative rounded-2xl border border-border/70 bg-card p-3.5 transition-opacity", floorDrag === floor && "opacity-40")}
                  data-floor-card
                  key={floor}
                  onDragOver={(event) => {
                    if (floorDrag === null) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    const before = event.clientY < rect.top + rect.height / 2;
                    if (floorOver?.floor !== floor || floorOver.before !== before) setFloorOver({ before, floor });
                  }}
                  onDrop={(event) => {
                    if (floorDrag === null) return;
                    event.preventDefault();
                    dropFloor(floor, floorOver?.floor === floor ? floorOver.before : true);
                  }}
                >
                  {/* Where the held floor lands: a green bar in the gap above or below this card. */}
                  {floorDrag !== null && floorDrag !== floor && floorOver?.floor === floor ? (
                    <span aria-hidden className={cn("pointer-events-none absolute inset-x-2 h-1 rounded-full bg-brand-teal", floorOver.before ? "-top-[10px]" : "-bottom-[10px]")} />
                  ) : null}
                  <div className="flex items-center gap-2">
                    {floors.length > 1 ? (
                      <button
                        aria-label={`Move ${title}: drag, or use the up and down arrow keys`}
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
                        disabled={busy}
                        draggable
                        onDragEnd={() => {
                          setFloorDrag(null);
                          setFloorOver(null);
                        }}
                        onDragStart={(event) => {
                          unpeek();
                          const card = event.currentTarget.closest("[data-floor-card]");
                          if (card instanceof HTMLElement) event.dataTransfer.setDragImage(card, 24, 24);
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", `floor:${floor}`);
                          // Folding the cards inside dragstart itself would cancel the drag in Chrome.
                          requestAnimationFrame(() => setFloorDrag(floor));
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                          event.preventDefault();
                          nudgeFloor(floor, event.key === "ArrowUp" ? -1 : 1);
                        }}
                        style={{ cursor: hand(floorDrag !== null) }}
                        title="Drag to move this floor"
                        type="button"
                      >
                        <Glyph className="size-4" name="grip" />
                      </button>
                    ) : null}
                    <button
                      aria-expanded={!shut}
                      aria-label={shut ? `Open ${title}` : `Fold ${title}`}
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg text-foreground transition hover:bg-muted"
                      onClick={() => setCollapsed((current) => (collapsed.includes(floor) ? current.filter((value) => value !== floor) : [...current, floor]))}
                      type="button"
                    >
                      <Glyph className={cn("size-4 transition-transform duration-300 ease-out", shut && "-rotate-90")} name="chevron-down" />
                    </button>
                    <span className="mr-auto min-w-0">
                      {renaming === floor ? (
                        <input
                          aria-label={`Name for ${floorName(floor)}`}
                          autoFocus
                          className="h-7 w-48 max-w-full rounded-lg border border-brand-teal bg-background px-2 font-heading text-[14px] font-semibold outline-none"
                          defaultValue={title}
                          maxLength={30}
                          onBlur={(event) => renameFloor(floor, event.currentTarget.value)}
                          onFocus={(event) => event.currentTarget.select()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") setRenaming(null);
                          }}
                          placeholder={floorName(floor)}
                        />
                      ) : (
                        <button
                          className="group flex max-w-full items-center gap-1.5 rounded-md text-left"
                          disabled={busy}
                          onClick={() => setRenaming(floor)}
                          title="Rename this floor"
                          type="button"
                        >
                          <span className="truncate font-heading text-[14px] font-semibold text-foreground">{title}</span>
                          <Glyph className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" name="pencil" />
                        </button>
                      )}
                      <span className="block text-[12px] text-muted-foreground">
                        {shown.length + ghostNumbers.length} rooms
                        {names?.[String(floor)] ? ` · ${floorName(floor)}` : ""}
                      </span>
                    </span>
                    <Stepper
                      label={`rooms on ${title}`}
                      onChange={(next) => {
                        markFresh(next > onFloor.length ? nextRoomNumbers(floor, taken, Math.min(next - onFloor.length, 40)) : []);
                        setFloorTarget(floor, next);
                      }}
                      value={goal ?? onFloor.length}
                    />
                    <Button
                      aria-label={`Remove ${nameOf(floor)}`}
                      className="size-9 rounded-xl text-destructive"
                      disabled={busy}
                      onClick={() => void removeFloor(floor)}
                      size="icon"
                      title={`Remove ${nameOf(floor)}`}
                      type="button"
                      variant="outline"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  {/* 0fr → 1fr animates the height without measuring it; `inert` keeps hidden tiles out of the tab order. */}
                  <div
                    className={cn("grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]", shut ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100")}
                    inert={shut}
                  >
                    <div className="-m-1 min-h-0 overflow-hidden p-1">
                    <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6 xl:grid-cols-8">
                      {shown.map((room) => {
                        const on = selected.includes(room.id);
                        const used = room.usedAs ? 0 : room.beds - room.free;
                        const full = room.free <= 0 && used > 0;
                        return (
                          <button
                            aria-pressed={on}
                            className={cn(
                              "relative flex flex-col items-center gap-1 rounded-xl border-2 py-2.5 transition hover:border-brand-teal",
                              on ? "border-brand-teal bg-brand-teal/10" : full ? "border-destructive/40" : room.usedAs ? "border-dashed border-border bg-muted/60" : "border-border",
                              dragId === room.id && "opacity-40",
                              overId === room.id && dragId !== room.id && "scale-[1.04] border-brand-teal ring-2 ring-brand-teal/30",
                              fresh.includes(room.number) && "room-fresh",
                            )}
                            draggable
                            key={room.id}
                            style={{ cursor: hand(dragId !== null) }}
                            onDragEnd={() => {
                              setDragId(null);
                              setOverId(null);
                            }}
                            onDragOver={(event) => {
                              const from = rooms.find((item) => item.id === dragId);
                              if (!from || from.floor !== room.floor) return;
                              event.preventDefault();
                              if (overId !== room.id) setOverId(room.id);
                            }}
                            onDragStart={(event) => {
                              unpeek();
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", room.id);
                              setDragId(room.id);
                            }}
                            onDrop={(event) => {
                              event.preventDefault();
                              dropOn(room, onFloor);
                            }}
                            onBlur={unpeek}
                            onClick={(event) => {
                              unpeek();
                              clickTile(room, event);
                            }}
                            onFocus={(event) => !editing && peek(room.id, event.currentTarget)}
                            onPointerEnter={(event) => event.pointerType === "mouse" && !editing && peek(room.id, event.currentTarget)}
                            onPointerLeave={unpeek}
                            type="button"
                          >
                            <span className="font-heading text-[15px] font-bold leading-tight text-foreground">{room.number}</span>
                            {/* A split room (101 of two kinds) names its kind under the shared number. */}
                            {rooms.some((other) => other.id !== room.id && other.number === room.number) && (
                              <span className="max-w-full truncate px-1 text-[10px] font-semibold text-brand-teal">{roomTypeLabel(room.roomType)}</span>
                            )}
                            {room.usedAs ? (
                              // Not for residents: what it is used as, in place of its beds.
                              <span className="flex max-w-full items-center gap-1 px-1 text-[10.5px] font-semibold text-muted-foreground">
                                <Glyph className="size-3 shrink-0" name="ban" />
                                <span className="truncate">{room.usedAs}</span>
                              </span>
                            ) : (
                              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                <Glyph className={cn("size-3.5", on && "text-brand-teal")} name="bed" />
                                {room.beds}
                              </span>
                            )}
                            {used > 0 ? (
                              <span className="h-1 w-3/4 overflow-hidden rounded-full bg-muted">
                                <span className={cn("block h-full rounded-full", full ? "bg-destructive" : "bg-brand-teal")} style={{ width: `${(used / room.beds) * 100}%` }} />
                              </span>
                            ) : null}
                            {on ? <Glyph className="absolute -bottom-1.5 -right-1.5 size-4 rounded-full bg-background text-brand-teal" name="checkmark-circle" variant="solid" /> : null}
                          </button>
                        );
                      })}
                      {/* Same key as the real tile that replaces it, so the fade carries on without a flash. */}
                      {ghostNumbers.map((number) => (
                        <button
                          className="room-fresh relative flex flex-col items-center gap-1 rounded-xl border-2 border-border py-2.5"
                          disabled
                          key={number}
                          type="button"
                        >
                          <span className="font-heading text-[15px] font-bold leading-tight text-foreground">{number}</span>
                          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                            <Glyph className="size-3.5" name="bed" />
                            {ghostBeds}
                          </span>
                        </button>
                      ))}
                    </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {floors.length ? (
              <button
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-border py-3 text-[13px] font-semibold text-brand-teal transition hover:border-brand-teal"
                disabled={busy}
                onClick={() => addFloor(nextFloor)}
                type="button"
              >
                <Plus className="size-4" />
                Add {nameOf(nextFloor).toLowerCase()}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {tip && rooms.find((room) => room.id === tip.roomId) ? <RoomTip names={names} open={tip.open} rect={tip.rect} room={rooms.find((room) => room.id === tip.roomId) as Room} /> : null}

      {leavingFloor !== null ? (
        <RemoveFloorDialog
          busy={busy}
          floor={leavingFloor}
          names={names}
          onClose={() => setLeavingFloor(null)}
          onConfirm={(moves) => void moveAndRemoveFloor(leavingFloor, moves)}
          rooms={rooms}
        />
      ) : null}

      <Dialog onOpenChange={(open) => (open ? null : setEditing(null))} open={editing !== null}>
        <DialogContent className="sm:max-w-md">
          {editing ? (
            <form
              className="grid gap-4"
              key={editing.id}
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const number = String(form.get("number") ?? "").trim();
                const roomType = String(form.get("roomType") ?? editing.roomType);
                // "" = for residents; "Other" takes the typed words.
                const use = usedAs === "Other" ? String(form.get("usedAsOther") ?? "").trim() : usedAs;

                void run(
                  () =>
                    browserApi(`${BASE}/${editing.id}`, {
                      body: JSON.stringify({
                        ...(number !== editing.number ? { number } : {}),
                        ...(roomType !== editing.roomType ? { beds: bedsIn(roomType), roomType } : {}),
                        ...(use !== (editing.usedAs ?? "") ? { usedAs: use } : {}),
                      }),
                      method: "PATCH",
                    }),
                  `Room ${number} saved.`,
                ).then((ok) => ok && setEditing(null));
              }}
            >
              <DialogHeader>
                <DialogTitle>Room {editing.number}</DialogTitle>
                <DialogDescription>
                  {nameOf(editing.floor)} · {editing.usedAs ? `Not for residents · ${editing.usedAs}` : `${editing.beds - editing.free} / ${editing.beds} taken`}
                </DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <label className={LABEL}>
                  Room number
                  <input className={INPUT} defaultValue={editing.number} name="number" required />
                </label>
                <label className={LABEL}>
                  Type
                  <select className={INPUT} defaultValue={editing.roomType} name="roomType">
                    {types.map((type) => (
                      <option key={type} value={type}>{`${roomTypeLabel(type)} (${beds(type)})`}</option>
                    ))}
                  </select>
                </label>
              </div>
              {/* A gym is a gym; giving the room another type above turns it back into a room. */}
              <div className="grid gap-2" hidden={spaces.includes(editing.roomType)}>
                <label className={LABEL}>
                  Used for
                  <select
                    className={INPUT}
                    disabled={editing.residents.length > 0}
                    onChange={(event) => setUsedAs(event.target.value)}
                    title={editing.residents.length > 0 ? "Move its residents to another room first" : undefined}
                    value={usedAs}
                  >
                    <option value="">Residents</option>
                    {ROOM_USES.map((use) => (
                      <option key={use} value={use}>{`${use} · not for residents`}</option>
                    ))}
                    <option value="Other">Other · not for residents</option>
                  </select>
                </label>
                {usedAs === "Other" ? (
                  <input
                    aria-label="What the room is used for"
                    autoFocus
                    className={INPUT}
                    defaultValue={editing.usedAs && !ROOM_USES.includes(editing.usedAs) ? editing.usedAs : ""}
                    maxLength={40}
                    name="usedAsOther"
                    placeholder="Laundry, prayer room…"
                    required
                  />
                ) : null}
                {editing.residents.length > 0 ? <p className="text-[11.5px] text-muted-foreground">To use it for something else, move its residents to another room first.</p> : null}
              </div>
              <div className="grid gap-2">
                <BedMarks room={editing} />
                <p className="text-[12px] text-muted-foreground">
                  {editing.usedAs ? "No resident beds" : editing.free > 0 ? `${editing.free} of ${editing.beds} ${editing.beds === 1 ? "bed" : "beds"} free` : "Full"} · {roomTypeLabel(editing.roomType)} · {nameOf(editing.floor)}
                </p>
              </div>
              <div className="grid gap-1">
                <p className="text-[11px] font-semibold text-muted-foreground">Living here</p>
                {editing.residents.length ? (
                  editing.residents.map((person) => (
                    <div className="flex items-center gap-3 rounded-xl py-1.5" key={person.id}>
                      <Initial name={person.name} photo={person.photo} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-foreground">{person.name}</p>
                        {person.since ? <p className="text-[11.5px] text-muted-foreground">Since {new Date(person.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</p> : null}
                      </div>
                      {person.due === undefined ? null : person.due > 0 ? (
                        <span className="rounded-full bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning">{formatMoney(person.due)} due</span>
                      ) : (
                        <span className="rounded-full bg-brand-teal/10 px-2 py-0.5 text-[11px] font-semibold text-brand-teal">Paid up</span>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-[13px] text-muted-foreground">Nobody lives here yet.</p>
                )}
              </div>
              <DialogFooter className="sm:justify-between">
                <Button
                  className="text-destructive"
                  disabled={busy || editing.residents.length > 0}
                  onClick={async () => {
                    const room = editing;
                    const ok = await confirm({
                      actionLabel: "Delete room",
                      description: "Only an empty room can be removed.",
                      title: `Delete Room ${room.number}?`,
                      tone: "destructive",
                    });

                    if (ok && (await run(() => browserApi(`${BASE}/${room.id}`, { method: "DELETE" }), `Room ${room.number} removed.`))) {
                      setEditing(null);
                    }
                  }}
                  title={editing.residents.length > 0 ? "Move its residents first" : undefined}
                  type="button"
                  variant="outline"
                >
                  <Trash2 className="size-4" />
                  Delete room
                </Button>
                <Button disabled={busy} type="submit">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  Save
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
