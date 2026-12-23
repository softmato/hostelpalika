"use client";

import { useState } from "react";

import { EmptyInline, PortalPageHeader, RoleButton, SectionCard } from "@/app/_components/portal-dashboard-ui";
import { Input, LoadingRows } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";
import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { FactChip } from "./daily-portal-ui";

const ENDPOINT = "/api/v1/resident/room";

type FreeRoom = { beds: number; floor: number; free: number; id: string; number: string; roomType: string };

type MyRoom = {
  current: { floor: number | null; number: string | null; roomType: string } | null;
  floorNames?: Record<string, string>;
  freeRooms: FreeRoom[];
  request: {
    declineReason: string | null;
    id: string;
    status: "PENDING" | "DECLINED";
    to: { floor: number; number: string; roomType: string } | null;
  } | null;
  tracking: boolean;
};

function floorTitle(floor: number, names?: Record<string, string>) {
  if (names?.[String(floor)]) return names[String(floor)]!;
  if (floor === 0) return "Ground floor";
  if (floor < 0) return floor === -1 ? "Basement" : `Basement ${-floor}`;

  const tens = floor % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][floor % 10] ?? "th");

  return `${floor}${suffix} floor`;
}

/** Where I am, and asking for a free bed elsewhere. Nothing moves until a warden confirms. */
export function ResidentMyRoomPage() {
  const resource = usePortalResource<MyRoom>(ENDPOINT, { errorMessage: "Could not load your room." });
  const [target, setTarget] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const mine = resource.data ?? null;
  const floors = [...new Set((mine?.freeRooms ?? []).map((room) => room.floor))].sort((a, b) => a - b);

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      toast.success(done);
      setTarget(null);
      setNote("");
      await resource.refreshAsync();
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "That did not work" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[900px] space-y-5">
      <PortalPageHeader description="Your room, and asking for another one." title="My room" />

      {!mine ? (
        resource.state === "error" ? <EmptyInline label={resource.message || "Could not load your room."} /> : <LoadingRows />
      ) : (
        <>
          <section className="rounded-2xl border border-border/70 bg-card p-5">
            <p className="font-heading text-2xl font-bold tracking-tight">
              {mine.current?.number ? `Room ${mine.current.number}` : "No room given yet"}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {mine.current?.roomType ? <FactChip glyph="bed">{roomTypeLabel(mine.current.roomType)}</FactChip> : null}
              {typeof mine.current?.floor === "number" ? (
                <FactChip glyph="business">{floorTitle(mine.current.floor, mine.floorNames)}</FactChip>
              ) : null}
            </div>
          </section>

          {!mine.tracking ? (
            <EmptyInline glyph="bed" label="Ask your warden if you want to change room." />
          ) : mine.request?.status === "PENDING" ? (
            <SectionCard
              actions={
                <Button
                  disabled={busy}
                  onClick={() => void run(() => browserApi(ENDPOINT, { method: "DELETE" }), "Request cancelled")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Cancel request
                </Button>
              }
              title="Waiting for the warden"
            >
              <p className="text-[13.5px] text-muted-foreground">
                You asked for {mine.request.to ? `room ${mine.request.to.number} (${roomTypeLabel(mine.request.to.roomType)})` : "a room"}.
              </p>
            </SectionCard>
          ) : (
            <SectionCard title="Ask for another room">
              {mine.request?.status === "DECLINED" ? (
                <p className="mb-4 rounded-xl bg-muted/60 px-3 py-2 text-[13px] text-foreground">
                  Last request not approved{mine.request.declineReason ? `: ${mine.request.declineReason}` : "."}
                </p>
              ) : null}
              {mine.freeRooms.length === 0 ? (
                <EmptyInline glyph="bed" label="No free bed right now." />
              ) : (
                <div className="space-y-5">
                  {floors.map((floor) => (
                    <div key={floor}>
                      <p className="mb-2 text-[12.5px] font-medium text-muted-foreground">{floorTitle(floor, mine.floorNames)}</p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {mine.freeRooms
                          .filter((room) => room.floor === floor)
                          .map((room) => (
                            <button
                              aria-pressed={target === room.id}
                              className={cn(
                                "min-h-16 rounded-xl border px-3 py-2.5 text-left transition hover:bg-muted/50",
                                target === room.id ? "border-transparent ring-2 ring-role-team" : "border-border/70",
                              )}
                              key={room.id}
                              onClick={() => setTarget(target === room.id ? null : room.id)}
                              type="button"
                            >
                              <span className="block text-[13.5px] font-semibold">{room.number}</span>
                              <span className="block truncate text-[12.5px] text-muted-foreground">
                                {roomTypeLabel(room.roomType)} · {room.free} free
                              </span>
                            </button>
                          ))}
                      </div>
                    </div>
                  ))}
                  <Input
                    label="Why (optional)"
                    name="note"
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Closer to my friend, quieter floor"
                    value={note}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[12.5px] text-muted-foreground">Your rent follows the room&apos;s type.</p>
                    <RoleButton
                      className="h-10 px-5"
                      disabled={!target || busy}
                      onClick={() =>
                        void run(
                          () =>
                            browserApi(ENDPOINT, {
                              body: JSON.stringify({ note: note.trim() || undefined, toRoomId: target }),
                              method: "POST",
                            }),
                          "Sent to your warden",
                        )
                      }
                      tone="team"
                    >
                      Send to warden
                    </RoleButton>
                  </div>
                </div>
              )}
            </SectionCard>
          )}
        </>
      )}
    </div>
  );
}
