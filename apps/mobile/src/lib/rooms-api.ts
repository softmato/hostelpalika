import { REALTIME_TOPIC } from "@/constants/topics";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import { defineQuery, type Query } from "@/lib/query-cache";

/**
 * Floors and numbered rooms (docs/FIELD_FIXES_2026_10.md §3): the hostel's
 * floor plan, who is in each room, room change requests, and the resident's
 * own "My room".
 */

export type Room = {
  beds: number;
  floor: number;
  free: number;
  id: string;
  number: string;
  /** `due`, `photo` and `since` come with the staff layout; absent before that deploy. */
  residents: { due?: number; id: string; name: string; photo?: string | null; since?: string | null }[];
  roomType: string;
  /** Set = not for residents: what the room is used as (Office room, Kitchen…). Never offered to a resident. */
  usedAs?: string;
};

/** Floor names and the owner's floor order, as the layout carries them. */
export type FloorPlanNames = { floorNames?: Record<string, string>; floorOrder?: number[] };

export type RoomLayout = {
  /** Owner-chosen floor names by floor number; absent until one is named. */
  floorNames?: Record<string, string>;
  /** The floors top to bottom as the owner dragged them; absent = number order. */
  floorOrder?: number[];
  pendingRequests: number;
  rooms: Room[];
  roomTypes: string[];
  /** Same figures in both modes — the server derives them once. Absent before that deploy. */
  totals?: { beds: number; free: number; rooms: number };
  tracking: boolean;
  unassigned: { id: string; name: string; roomType: string }[];
};

export type RoomPlace = { floor: number; free?: number; number: string; roomType: string };

export type RoomRequest = {
  createdAt: string;
  from: RoomPlace | null;
  id: string;
  note: string | null;
  resident: { id: string; name: string };
  to: RoomPlace | null;
};

export type MyRoom = {
  current: { floor: number | null; number: string | null; roomType: string } | null;
  /** The owner's floor names, only when there are any. */
  floorNames?: Record<string, string>;
  freeRooms: Omit<Room, "residents">[];
  request: {
    createdAt: string;
    declineReason: string | null;
    id: string;
    status: "PENDING" | "DECLINED";
    to: RoomPlace | null;
  } | null;
  tracking: boolean;
};

/** "Ground floor", "1st floor", "Basement" — the server's wording. */
export function floorLabel(floor: number) {
  if (floor === 0) return "Ground floor";
  if (floor < 0) return floor === -1 ? "Basement" : `Basement ${-floor}`;

  const tens = floor % 100;
  const suffix =
    tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[floor % 10] ?? "th";

  return `${floor}${suffix} floor`;
}

/** The owner's name for a floor, else its ordinal. */
export function floorTitle(floor: number, names?: Record<string, string> | null) {
  return names?.[String(floor)] || floorLabel(floor);
}

/** "Room 204 · 2nd floor", or null when they have no room. */
export function roomLine(room: { floor?: number | null; number?: string | null } | null | undefined, names?: Record<string, string> | null) {
  if (!room?.number) return null;

  return room.floor === null || room.floor === undefined
    ? `Room ${room.number}`
    : `Room ${room.number} · ${floorTitle(room.floor, names)}`;
}

/** Rooms grouped by floor: the owner's dragged order first, any floor not in it after, lowest first. */
export function byFloor<T extends { floor: number }>(rooms: T[], order?: number[] | null): { floor: number; rooms: T[] }[] {
  const floors = new Map<number, T[]>();

  for (const room of rooms) floors.set(room.floor, [...(floors.get(room.floor) ?? []), room]);

  const rank = (floor: number) => {
    const at = order?.indexOf(floor) ?? -1;
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };

  return [...floors.entries()].sort(([a], [b]) => rank(a) - rank(b) || a - b).map(([floor, list]) => ({ floor, rooms: list }));
}

/**
 * "101" + 5 → 101…105. A number with letters keeps them: "A1" + 3 → A1, A2, A3.
 * Anything it cannot count from is returned alone.
 */
export function roomNumbers(first: string, count: number): string[] {
  const match = /^(.*?)(\d+)$/.exec(first.trim());

  if (!match || count <= 1) return first.trim() ? [first.trim()] : [];

  const [, prefix, digits] = match;
  const start = Number(digits);

  return Array.from({ length: Math.min(count, 100) }, (_, index) =>
    `${prefix}${String(start + index).padStart(digits.length, "0")}`,
  );
}

export async function getRoomLayout() {
  return unwrap(await api.get<ApiEnvelope<RoomLayout>>("/hostel-admin/rooms"));
}

export async function addRooms(input: { beds: number; floor: number; numbers: string[]; roomType: string }) {
  return unwrap(await api.post<ApiEnvelope<RoomLayout>>("/hostel-admin/rooms", input));
}

export async function updateRoom(
  id: string,
  /** `usedAs`: what the room is used as instead of residents; "" gives it back to residents. */
  input: { beds?: number; floor?: number; number?: string; roomType?: string; usedAs?: string },
) {
  return unwrap(await api.patch<ApiEnvelope<RoomLayout>>(`/hostel-admin/rooms/${id}`, input));
}

/** Saves where the owner dragged a floor's rooms; the web reads the same order. */
export async function orderRooms(floor: number, ids: string[]) {
  return unwrap(await api.put<ApiEnvelope<RoomLayout>>("/hostel-admin/rooms/order", { floor, ids }));
}

export async function deleteRoom(id: string) {
  return unwrap(await api.delete<ApiEnvelope<RoomLayout>>(`/hostel-admin/rooms/${id}`));
}

/**
 * Many empty rooms at once. Each DELETE re-derives the type counts and answers
 * with the whole layout, so one at a time is N round trips of that. These go
 * together instead, and the last one goes alone after they settle so the counts
 * it derives see every earlier removal. Failures are rethrown after that.
 */
export async function deleteRooms(ids: string[]) {
  const last = ids.at(-1);
  if (last === undefined) return undefined;
  const settled = await Promise.allSettled(ids.slice(0, -1).map((id) => deleteRoom(id)));
  const layout = await deleteRoom(last);
  const failed = settled.find((result) => result.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
  return layout;
}

/** Saves the floors top to bottom as the owner dragged them; the web reads the same order. */
export async function setFloorOrder(floors: number[]) {
  return unwrap(await api.put<ApiEnvelope<RoomLayout>>("/hostel-admin/rooms/floor-order", { floors }));
}

/** Name a floor; an empty name puts its ordinal back. */
export async function renameFloor(floor: number, name: string) {
  return unwrap(await api.put<ApiEnvelope<RoomLayout>>("/hostel-admin/rooms/floor-names", { floor, name }));
}

export async function setRoomTracking(enabled: boolean) {
  return unwrap(await api.put<ApiEnvelope<RoomLayout>>("/hostel-admin/rooms/tracking", { enabled }));
}

export async function listRoomRequests() {
  return unwrap(await api.get<ApiEnvelope<{ requests: RoomRequest[] }>>("/hostel-admin/rooms/requests"));
}

export async function answerRoomRequest(id: string, action: "approve" | "decline", reason?: string) {
  return unwrap(
    await api.post<ApiEnvelope<{ requests: RoomRequest[] }>>(`/hostel-admin/rooms/requests/${id}`, {
      action,
      reason,
    }),
  );
}

/** Staff put a resident in a room directly. */
export async function setResidentRoom(residentId: string, roomId: string) {
  return unwrap(
    await api.put<ApiEnvelope<{ room: RoomPlace & { id: string } }>>(`/hostel-admin/residents/${residentId}/room`, {
      roomId,
    }),
  );
}

export async function getMyRoom() {
  return unwrap(await api.get<ApiEnvelope<MyRoom>>("/resident/room"));
}

export async function askRoomChange(toRoomId: string, note?: string) {
  return unwrap(await api.post<ApiEnvelope<MyRoom>>("/resident/room", { note, toRoomId }));
}

export async function cancelRoomChange() {
  return unwrap(await api.delete<ApiEnvelope<MyRoom>>("/resident/room"));
}

export const roomsQuery = {
  layout: (): Query<RoomLayout> => defineQuery("admin:rooms", [REALTIME_TOPIC.ROOMS, REALTIME_TOPIC.RESIDENTS], getRoomLayout),
  mine: (): Query<MyRoom> => defineQuery("resident:room", [REALTIME_TOPIC.ROOMS], getMyRoom),
  requests: (): Query<{ requests: RoomRequest[] }> =>
    defineQuery("admin:room-requests", [REALTIME_TOPIC.ROOMS], listRoomRequests),
} as const;
