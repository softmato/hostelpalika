"use client";

import { bedsForRoomType, bedsLabel, bedsOfType, looksShared, ROOM_ITEM_IDEAS, ROOM_ITEMS_LIMIT, ROOM_TYPE_OPTIONS, roomTypeLabel, SPACE_ITEM_IDEAS, UNIT_TYPE_OPTIONS } from "@hostel/shared/constants/room-types";
import { ImagePlus, Loader2, Pencil, Plus, Trash2 } from "@/components/icons";
import { useCallback, useState, type ChangeEvent } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { currency } from "@/app/_components/shared-ui";
import { Glyph } from "@/components/glyph";
import { useMediaViewer } from "@/components/media-viewer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import type { ShortStaySettingsView } from "@/lib/bookings/booking.types";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { photosOfKind, resolveHostelPhotoUrls, type HostelPhoto } from "@/lib/hostel-photos";
import { normalizeBedType } from "@/lib/finance/bed-type";
import { usePortalResource } from "@/lib/portal-query";
import { acceptAttribute } from "@/lib/uploads/accepts";
import { uploadFiles } from "@/lib/uploads/uploader";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

import type { RoomConfiguration, SharedSpace } from "./core-portal-shared";

/** Mirrors PHOTO_LIMITS.ROOM in hostel-profile.service — counted per room type. */
const ROOM_PHOTO_LIMIT = 10;
const ROOMS_URL = "/api/v1/hostel-admin/rooms";
const ROOM_TYPES_URL = "/api/v1/hostel-admin/room-types";
/** The per-day rates: one store with online short stays, so a unit's night costs the same either way. */
const SHORT_STAYS_URL = "/api/v1/hostel-admin/bookings/short-stays";
const INPUT = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-brand-teal";
/** What is let: one bed, the whole room, or nothing (a gym, a hall). */
type Let = "bed" | "unit" | "none";
type HostelProfile = { hostel: { photos?: HostelPhoto[]; roomConfigurations: RoomConfiguration[]; sharedSpaces?: SharedSpace[] } };

const LABEL = "grid gap-1 text-xs font-semibold text-muted-foreground";

/**
 * The hostel's room types — Single, Double sharing… — each with its beds per
 * room, its rent from the rate card and its photos. With floors on, a type's
 * room count comes from the rooms placed on the floors below; with floors off,
 * the counts are typed here.
 *
 * Removing a type asks for the PIN, is refused while anybody lives in one of
 * its beds, and takes its numbered rooms with it (`updateHostelAdminProfile`).
 */
export function RoomTypesPanel() {
  const profile = usePortalResource<HostelProfile>(
    hostelAdminEndpoints.profile,
    { errorMessage: "Could not load room types." },
  );
  const layout = usePortalResource<{ tracking: boolean }>(ROOMS_URL);
  // Absent for a login that cannot read it: the per-day rate field just does not show.
  const shortStays = usePortalResource<ShortStaySettingsView>(SHORT_STAYS_URL);
  const dailyRateOf = (roomType: string) => shortStays.data?.rooms.find((room) => room.roomType === roomType)?.dailyRate ?? null;
  const tracking = layout.data?.tracking ?? true;
  const configurations = profile.data?.hostel.roomConfigurations ?? [];
  const spaces = profile.data?.hostel.sharedSpaces ?? [];
  const photos = profile.data?.hostel.photos ?? [];
  const { confirm, confirmDialog } = useConfirm();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RoomConfiguration | null>(null);
  const [editingSpace, setEditingSpace] = useState<SharedSpace | null>(null);
  const [photosFor, setPhotosFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Types being saved: the dialog closes at once and these show as skeleton cards.
  const [pending, setPending] = useState<string[]>([]);

  /**
   * Writes a whole list, or both; `true` when the server took it. A rename goes
   * last: everything before it still speaks of the type by its old name.
   */
  const save = useCallback(
    async ({ rename, rooms, spaces: nextSpaces }: { rename?: { from: string; to: string }; rooms?: RoomConfiguration[]; spaces?: SharedSpace[] }, done: string) => {
      setBusy(true);

      try {
        await browserApi(hostelAdminEndpoints.profile, {
          body: JSON.stringify({
            ...(nextSpaces ? { sharedSpaces: nextSpaces } : {}),
            roomConfigurations: rooms?.map((config) => ({
              bedName: config.bedName ?? "",
              bedsPerRoom: config.bedsPerRoom,
              items: config.items ?? [],
              mealInclusion: config.mealInclusion ?? "Included",
              // Carried through, never typed here: the rate card prices a room type.
              monthlyRent: config.monthlyRent,
              rooms: config.rooms,
              roomType: config.roomType,
              unit: config.unit ?? false,
              vacantBeds: config.vacantBeds,
            })),
          }),
          method: "PATCH",
        });
        if (rename) {
          await browserApi(ROOM_TYPES_URL, { body: JSON.stringify(rename), method: "PATCH" });
        }
        toast.success({ title: done });
        return true;
      } catch (error) {
        toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not saved" });
        return false;
      } finally {
        // Also after a failure: the list may have saved before the rename was refused.
        await Promise.allSettled([profile.refreshAsync(), layout.refreshAsync(), ...(rename ? [shortStays.refreshAsync()] : [])]);
        setBusy(false);
      }
    },
    [layout, profile, shortStays],
  );

  async function removeSpace(space: SharedSpace) {
    const ok = await confirm({
      actionLabel: "Remove",
      description: "Its photos and its place on the floors go with it.",
      pin: true,
      title: `Remove ${space.name}?`,
      tone: "destructive",
    });

    if (ok && (await save({ spaces: spaces.filter((item) => item.name !== space.name) }, `${space.name} removed.`))) setEditingSpace(null);
  }

  /** Sets one type's per-day rate; the rest of the short-stay settings stay as they are. */
  async function saveDailyRate(roomType: string, dailyRate: number | null) {
    const settings = shortStays.data;
    if (!settings) return true;

    try {
      await browserApi(SHORT_STAYS_URL, {
        body: JSON.stringify({
          enabled: settings.enabled,
          minNights: settings.minNights,
          rates: [
            ...settings.rooms
              .filter((room) => room.roomType !== roomType && room.dailyRate)
              .map((room) => ({ dailyRate: room.dailyRate, roomType: room.roomType })),
            ...(dailyRate ? [{ dailyRate, roomType }] : []),
          ],
        }),
        method: "PUT",
      });
      await shortStays.refreshAsync();
      return true;
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Per-day rate not saved" });
      return false;
    }
  }

  async function remove(config: RoomConfiguration) {
    const ok = await confirm({
      actionLabel: "Remove",
      description: tracking
        ? "Its numbered rooms on every floor go with it. Refused while anybody lives in one of its beds."
        : "Refused while anybody lives in one of its beds.",
      pin: true,
      title: `Remove ${roomTypeLabel(config.roomType)}?`,
      tone: "destructive",
    });

    if (ok && (await save({ rooms: configurations.filter((item) => item.roomType !== config.roomType) }, `${roomTypeLabel(config.roomType)} removed.`))) {
      setEditing(null);
    }
  }

  if (!profile.data) {
    return <div className="h-28 animate-pulse rounded-2xl bg-muted" />;
  }

  return (
    <section className="space-y-3">
      {confirmDialog}
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="font-heading text-[15px] font-semibold text-foreground">Room types</h2>
          <p className="text-[12.5px] text-muted-foreground">Rooms you rent, and shared spaces like a gym or study hall.</p>
        </div>
        <Button disabled={busy} onClick={() => setAdding(true)} size="sm" type="button" variant="outline">
          <Plus className="size-3.5" />
          Add room type
        </Button>
      </div>

      {configurations.length + spaces.length === 0 && pending.length === 0 ? (
        <button
          className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border px-4 py-8 text-center transition hover:border-brand-teal"
          onClick={() => setAdding(true)}
          type="button"
        >
          <span className="flex size-11 items-center justify-center rounded-full bg-brand-teal/10 text-brand-teal">
            <Plus className="size-5" />
          </span>
          <span className="text-sm font-semibold text-foreground">Add your first room type</span>
          <span className="text-xs text-muted-foreground">Single, Double sharing, Triple… then place the rooms on floors.</span>
        </button>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {configurations.map((config) => {
            const own = photosOfKind(photos, "ROOM", config.roomType);
            const cover = own[0]?.url ?? resolveHostelPhotoUrls(photos, "ROOM", config.roomType)[0];
            const beds = config.rooms * config.bedsPerRoom;
            const daily = dailyRateOf(config.roomType);

            return (
              <article className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-2.5" key={config.roomType}>
                <button
                  aria-label={`${config.roomType} photos`}
                  className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-muted"
                  onClick={() => setPhotosFor(config.roomType)}
                  type="button"
                >
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img alt="" className={cn("size-full object-cover", own.length === 0 && "opacity-50 grayscale")} src={cover} />
                  ) : (
                    <span className="flex size-full items-center justify-center text-muted-foreground">
                      <ImagePlus className="size-5" />
                    </span>
                  )}
                  <span className="absolute bottom-1 right-1 rounded-full bg-black/60 px-1.5 text-[10px] font-semibold text-white">
                    {own.length}
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{roomTypeLabel(config.roomType)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {config.unit
                      ? `${config.bedName ? `Whole unit · ${config.bedName}` : "Whole unit"} · ${config.rooms} ${config.rooms === 1 ? "unit" : "units"} · ${config.vacantBeds}/${beds} free`
                      : `${bedsLabel(config)} a room · ${config.rooms} ${config.rooms === 1 ? "room" : "rooms"} · ${config.vacantBeds}/${beds} free`}
                  </p>
                  <p className={cn("text-xs font-semibold", config.monthlyRent || daily ? "text-foreground" : "text-warning")}>
                    {[config.monthlyRent ? `${currency(config.monthlyRent)}/mo` : null, daily ? `${currency(daily)}/night` : null]
                      .filter(Boolean)
                      .join(" · ") || "Rent not set"}
                  </p>
                  {config.items?.length ? <p className="truncate text-xs text-muted-foreground">{config.items.join(", ")}</p> : null}
                </div>
                <Button aria-label={`Edit ${roomTypeLabel(config.roomType)}`} onClick={() => setEditing(config)} size="icon" type="button" variant="ghost">
                  <Pencil className="size-4" />
                </Button>
              </article>
            );
          })}
          {spaces.map((space) => {
            const own = photosOfKind(photos, "ROOM", space.name);

            return (
              <article className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-2.5" key={`space-${space.name}`}>
                <button
                  aria-label={`${space.name} photos`}
                  className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-muted"
                  onClick={() => setPhotosFor(space.name)}
                  type="button"
                >
                  {own[0]?.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img alt="" className="size-full object-cover" src={own[0].url} />
                  ) : (
                    <span className="flex size-full items-center justify-center text-muted-foreground">
                      <ImagePlus className="size-5" />
                    </span>
                  )}
                  <span className="absolute bottom-1 right-1 rounded-full bg-black/60 px-1.5 text-[10px] font-semibold text-white">
                    {own.length}
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{space.name}</p>
                  <p className="text-xs text-muted-foreground">Shared space · no beds</p>
                  {space.items.length ? <p className="truncate text-xs text-muted-foreground">{space.items.join(", ")}</p> : null}
                </div>
                <Button aria-label={`Edit ${space.name}`} onClick={() => setEditingSpace(space)} size="icon" type="button" variant="ghost">
                  <Pencil className="size-4" />
                </Button>
              </article>
            );
          })}
          {pending.map((name) => (
            <article
              aria-busy="true"
              className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-2.5"
              key={`pending-${name}`}
            >
              <Skeleton className="size-14 shrink-0 rounded-xl" />
              <div className="grid min-w-0 flex-1 gap-1.5">
                <span className="truncate text-sm font-semibold text-foreground">{roomTypeLabel(name)}</span>
                <Skeleton className="h-3 w-24" />
              </div>
            </article>
          ))}
        </div>
      )}

      {adding ? (
        <AddRoomTypeDialog
          busy={busy}
          existing={[...configurations.map((config) => config.roomType), ...spaces.map((space) => space.name)]}
          onAdd={async (added) => {
            setAdding(false);
            setPending(added.map((item) => item.roomType));
            const toRent = added.filter((item) => item.kind !== "none");
            const toShare = added.filter((item) => item.kind === "none");
            await save(
              {
                ...(toRent.length
                  ? {
                      rooms: [
                        ...configurations,
                        // Unpriced until the rate card prices it — zero is "not priced".
                        ...toRent.map(({ bedName, beds, items, kind, roomType }) => ({
                          bedName,
                          bedsPerRoom: kind === "unit" ? 1 : beds,
                          items,
                          mealInclusion: "Included",
                          monthlyRent: 0,
                          rooms: 0,
                          roomType,
                          unit: kind === "unit",
                          vacantBeds: 0,
                        })),
                      ],
                    }
                  : {}),
                ...(toShare.length ? { spaces: [...spaces, ...toShare.map(({ items, roomType }) => ({ items, name: roomType }))] } : {}),
              },
              added.length === 1 ? `${roomTypeLabel(added[0].roomType)} added.` : `${added.length} room types added.`,
            );
            // Saved or not (save toasts the failure), the list is the truth again.
            setPending([]);
          }}
          onClose={() => setAdding(false)}
          tracking={tracking}
        />
      ) : null}

      <Dialog onOpenChange={(open) => (open ? null : setEditing(null))} open={editing !== null}>
        <DialogContent className="sm:max-w-md">
          {editing ? (
            <form
              className="grid gap-4"
              key={editing.roomType}
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const unit = form.get("let") === "unit";
                const items = itemsFrom(form, "items");
                const name = String(form.get("name") ?? "").trim();
                // The field starts with the name as shown, which can differ from the stored one.
                const rename = name && name !== roomTypeLabel(editing.roomType) ? { from: editing.roomType, to: name } : undefined;
                // A whole unit is one place, whatever beds are inside.
                const bedsPerRoom = unit ? 1 : Number(form.get("beds")) || bedsOfType(editing);
                const bedName = String(form.get("bedName") ?? "").trim();
                const rooms = tracking ? editing.rooms : Number(form.get("rooms")) || 0;
                const typedFree = Number(form.get("vacantBeds")) || 0;
                const taken = Math.max(0, editing.rooms * editing.bedsPerRoom - editing.vacantBeds);
                // Left as it was while the rooms or beds changed: beds already taken stay taken, the rest are free.
                const vacantBeds =
                  tracking || typedFree === editing.vacantBeds
                    ? Math.max(0, rooms * bedsPerRoom - taken)
                    : Math.min(typedFree, rooms * bedsPerRoom);
                const typedRate = form.get("dailyRate");
                const dailyRate = typedRate === null ? undefined : Number(typedRate) || null;

                void (async () => {
                  if (dailyRate !== undefined && dailyRate !== dailyRateOf(editing.roomType) && !(await saveDailyRate(editing.roomType, dailyRate))) {
                    return;
                  }
                  if (
                    await save(
                      {
                        rename,
                        rooms: configurations.map((config) =>
                          config.roomType === editing.roomType ? { ...config, bedName, bedsPerRoom, items, rooms, unit, vacantBeds } : config,
                        ),
                      },
                      `${rename?.to ?? roomTypeLabel(editing.roomType)} saved.`,
                    )
                  ) {
                    setEditing(null);
                  }
                })();
              }}
            >
              <DialogHeader>
                <DialogTitle>{roomTypeLabel(editing.roomType)}</DialogTitle>
                <DialogDescription>
                  {tracking ? "Rooms of this type are placed on the floors below." : "How many rooms, and how many beds are free now."}
                </DialogDescription>
              </DialogHeader>
              <label className={LABEL}>
                Name
                <input className={INPUT} defaultValue={roomTypeLabel(editing.roomType)} maxLength={80} name="name" required />
              </label>
              <BedFields
                bedName={editing.bedName}
                // A unit's stored count is its one place, so turning it off starts from the name.
                beds={editing.unit ? bedsForRoomType(editing.roomType) : bedsOfType(editing)}
                choices={["bed", "unit"]}
                starts={editing.unit ? "unit" : "bed"}
              />
              <ItemsField ideas={ROOM_ITEM_IDEAS} items={editing.items} />
              <div className="grid grid-cols-2 gap-3">
                {tracking ? null : (
                  <>
                    <label className={LABEL}>
                      Rooms
                      <input className={INPUT} defaultValue={editing.rooms} min={0} name="rooms" required type="number" />
                    </label>
                    <label className={LABEL}>
                      Free places
                      <input className={INPUT} defaultValue={editing.vacantBeds} min={0} name="vacantBeds" required type="number" />
                    </label>
                  </>
                )}
                {shortStays.data ? (
                  <label className={cn(LABEL, "col-span-2")}>
                    Per-day rate (Rs a night)
                    <input
                      className={INPUT}
                      defaultValue={dailyRateOf(editing.roomType) ?? ""}
                      inputMode="numeric"
                      min={0}
                      name="dailyRate"
                      placeholder="Blank = monthly only"
                      type="number"
                    />
                    <span className="font-normal">For residents added as a per-day stay. Online short stays use it too.</span>
                  </label>
                ) : null}
              </div>
              <DialogFooter className="sm:justify-between">
                <Button
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy}
                  onClick={() => void remove(editing)}
                  type="button"
                  variant="ghost"
                >
                  <Trash2 className="size-4" />
                  Remove
                </Button>
                <Button disabled={busy} type="submit">
                  {busy ? "Saving…" : "Save"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={(open) => (open ? null : setEditingSpace(null))} open={editingSpace !== null}>
        <DialogContent className="sm:max-w-md">
          {editingSpace ? (
            <form
              className="grid gap-4"
              key={editingSpace.name}
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const name = String(form.get("name") ?? "").trim();
                const items = itemsFrom(form, "items");

                void save(
                  {
                    rename: name && name !== editingSpace.name ? { from: editingSpace.name, to: name } : undefined,
                    spaces: spaces.map((space) => (space.name === editingSpace.name ? { ...space, items } : space)),
                  },
                  `${name} saved.`,
                ).then((ok) => ok && setEditingSpace(null));
              }}
            >
              <DialogHeader>
                <DialogTitle>{editingSpace.name}</DialogTitle>
                <DialogDescription>A shared space with no beds. It is never rented.</DialogDescription>
              </DialogHeader>
              <label className={LABEL}>
                Name
                <input className={INPUT} defaultValue={editingSpace.name} maxLength={40} name="name" required />
              </label>
              <ItemsField ideas={SPACE_ITEM_IDEAS} items={editingSpace.items} />
              <DialogFooter className="sm:justify-between">
                <Button
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy}
                  onClick={() => void removeSpace(editingSpace)}
                  type="button"
                  variant="ghost"
                >
                  <Trash2 className="size-4" />
                  Remove
                </Button>
                <Button disabled={busy} type="submit">
                  {busy ? "Saving…" : "Save"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {photosFor ? (
        <RoomPhotosDialog
          onChanged={() => void profile.refreshAsync()}
          onClose={() => setPhotosFor(null)}
          photos={photosOfKind(photos, "ROOM", photosFor)}
          roomType={photosFor}
        />
      ) : null}
    </section>
  );
}

const itemsFrom = (form: FormData, name: string) =>
  splitItems(form.getAll(name).map(String).join(",")).slice(0, ROOM_ITEMS_LIMIT);

/** "AC, 2 tables" → two items; the same thing twice counts once. */
function splitItems(text: string) {
  const items = text.split(",").map((item) => item.trim().slice(0, 60)).filter(Boolean);

  return items.filter((item, at) => items.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === at);
}

/** What is inside one room or space, in the owner's words. Read from the form with `itemsFrom`. */
function ItemsField({ ideas, items: starts, name = "items" }: { ideas: string[]; items?: string[]; name?: string }) {
  const [items, setItems] = useState(starts ?? []);
  const [typed, setTyped] = useState("");
  const add = (text: string) => setItems((current) => splitItems([...current, text].join(",")).slice(0, ROOM_ITEMS_LIMIT));
  const left = ideas.filter((idea) => !items.some((item) => item.toLowerCase() === idea.toLowerCase()));

  return (
    <div className="grid gap-2">
      <label className={LABEL}>
        What&apos;s inside (optional)
        {/* Named too, so words typed but not yet added are saved with the rest. */}
        <input
          className={INPUT}
          maxLength={200}
          name={name}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !typed.trim()) return;
            event.preventDefault();
            add(typed);
            setTyped("");
          }}
          placeholder="Type one and press Enter"
          value={typed}
        />
      </label>
      {items.map((item) => (
        <input key={item} name={name} type="hidden" value={item} />
      ))}
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <button
            aria-label={`Remove ${item}`}
            className="rounded-full bg-brand-teal px-2.5 py-1 text-xs font-semibold text-white"
            key={item}
            onClick={() => setItems((current) => current.filter((other) => other !== item))}
            type="button"
          >
            {item} ×
          </button>
        ))}
        {left.map((idea) => (
          <button
            className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:border-brand-teal hover:text-foreground"
            key={idea}
            onClick={() => add(idea)}
            type="button"
          >
            + {idea}
          </button>
        ))}
      </div>
    </div>
  );
}

const LET_WORDS: Record<Let, { hint: string; title: string }> = {
  bed: { hint: "Each bed has its own resident.", title: "Rent by the bed" },
  none: { hint: "A gym, hall, study room. Nobody lives in it.", title: "No beds, shared space" },
  unit: { hint: "A studio, flat or apartment. Counts as 1 place.", title: "Rent the whole room to one person" },
};

/**
 * The beds in one room of a type: how many, and what the owner calls them.
 * Read from the form as `${prefix}beds`, `${prefix}bedName` and `${prefix}let`.
 */
function BedFields({
  bedName,
  beds,
  choices,
  onKind,
  prefix = "",
  starts,
}: {
  bedName?: string;
  beds: number;
  /** The ways it can be let that the owner may pick; none = it is what it is. */
  choices?: Let[];
  onKind?: (kind: Let) => void;
  prefix?: string;
  /** Ours until the owner picks: it follows the name being typed. */
  starts: Let;
}) {
  const [picked, setPicked] = useState<Let | null>(null);
  const kind = picked ?? starts;
  const unit = kind === "unit";

  return (
    <>
      {choices ? (
        <div aria-label="How it is rented" className="grid gap-1.5" role="radiogroup">
          {choices.map((choice) => (
            <label
              className={cn("flex items-start gap-3 rounded-xl border px-3 py-2 text-sm", kind === choice ? "border-brand-teal bg-brand-teal/5" : "border-border")}
              key={choice}
            >
              <input
                checked={kind === choice}
                className="mt-0.5 size-4 accent-primary"
                name={`${prefix}let`}
                onChange={() => {
                  setPicked(choice);
                  onKind?.(choice);
                }}
                type="radio"
                value={choice}
              />
              <span>
                <span className="font-semibold text-foreground">{LET_WORDS[choice].title}</span>
                <span className="block text-xs text-muted-foreground">{LET_WORDS[choice].hint}</span>
              </span>
            </label>
          ))}
        </div>
      ) : null}
      {kind === "none" ? null : <div className="grid grid-cols-[7rem_1fr] gap-3">
        {unit ? null : (
          <label className={LABEL}>
            Beds in a room
            {/* Keyed: a new guess from the typed name replaces the old one. */}
            <input className={INPUT} defaultValue={beds} key={beds} max={40} min={1} name={`${prefix}beds`} required type="number" />
          </label>
        )}
        <label className={cn(LABEL, unit && "col-span-2")}>
          {unit ? "Beds inside (optional)" : "Bed name (optional)"}
          <input
            className={INPUT}
            defaultValue={bedName}
            maxLength={60}
            name={`${prefix}bedName`}
            placeholder={unit ? "1 King Size Bed" : "King Size Bed"}
          />
        </label>
      </div>}
    </>
  );
}

function AddRoomTypeDialog({
  busy,
  existing,
  onAdd,
  onClose,
  tracking,
}: {
  busy: boolean;
  existing: string[];
  /** Every type picked, in one save. */
  onAdd: (roomTypes: { bedName: string; beds: number; items: string[]; kind: Let; roomType: string }[]) => Promise<void>;
  onClose: () => void;
  tracking: boolean;
}) {
  // "Two Sharing" and "Double Sharing" are one room type spelled twice, so a
  // hostel that has either is not offered the other.
  const isTaken = (value: string) => {
    const [base, ...variant] = value.split(" — ");
    const kind = normalizeBedType(base);

    return existing.some((item) => {
      const [itemBase, ...itemVariant] = item.split(" — ");

      return (
        item.toLowerCase() === value.toLowerCase() ||
        (kind !== null && kind === normalizeBedType(itemBase) && variant.join() === itemVariant.join())
      );
    });
  };
  const choices = ROOM_TYPE_OPTIONS.filter((option) => !isTaken(option));
  const unitChoices = UNIT_TYPE_OPTIONS.filter((option) => !isTaken(option));
  // Nothing is picked for the owner; they tap every type the hostel has.
  const [picked, setPicked] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  // The owner's pick for their own type; null = our guess from its name.
  const [ownKind, setOwnKind] = useState<Let | null>(null);
  const other = custom.trim();
  const otherKind = ownKind ?? (looksShared(other) ? "none" : "bed");
  const tooLong = otherKind === "none" && other.length > 40;
  const otherTaken = Boolean(other) && (isTaken(other) || picked.some((item) => item.toLowerCase() === other.toLowerCase()));
  const names = other && !otherTaken ? [...picked, other] : picked;
  const toggle = (option: string) =>
    setPicked((current) => (current.includes(option) ? current.filter((item) => item !== option) : [...current, option]));

  return (
    <Dialog onOpenChange={(open) => (open ? null : onClose())} open>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add room types</DialogTitle>
          <DialogDescription>
            Pick every type you have. {tracking ? "Then add their rooms on a floor." : "Then set how many rooms each has."} Check the beds in each; we fill in the usual number.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (names.length) {
              const form = new FormData(event.currentTarget);

              void onAdd(
                names.map((roomType) => {
                  const prefix = picked.includes(roomType) ? `${roomType}:` : "other:";

                  return {
                    bedName: String(form.get(`${prefix}bedName`) ?? "").trim(),
                    beds: Number(form.get(`${prefix}beds`)) || bedsForRoomType(roomType),
                    items: itemsFrom(form, `${prefix}items`),
                    kind: picked.includes(roomType) ? (UNIT_TYPE_OPTIONS.includes(roomType) ? "unit" : "bed") : otherKind,
                    roomType,
                  };
                }),
              );
            }
          }}
        >
          <div className="flex flex-wrap gap-1.5">
            {[...choices, ...unitChoices].map((option) => (
              <button
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                  picked.includes(option) ? "border-brand-teal bg-brand-teal text-white" : "border-border text-foreground hover:bg-muted",
                )}
                aria-pressed={picked.includes(option)}
                key={option}
                onClick={() => toggle(option)}
                type="button"
              >
                {roomTypeLabel(option)}
              </button>
            ))}
          </div>
          <label className={LABEL}>
            Your own room type
            <input
              className={INPUT}
              maxLength={80}
              onChange={(event) => setCustom(event.target.value)}
              placeholder="Wow Suites - 1 AC Apartment, Gym…"
              value={custom}
            />
            {otherTaken ? <span className="font-normal text-destructive">You already have this type.</span> : null}
            {tooLong ? <span className="font-normal text-destructive">Keep a shared space&apos;s name within 40 letters.</span> : null}
          </label>
          {names.length ? (
            <div className="grid max-h-[40vh] gap-3 overflow-y-auto">
              {names.map((roomType) => {
                const own = !picked.includes(roomType);

                return (
                  <fieldset className="grid gap-2 rounded-xl bg-muted/40 p-3" key={own ? "other:" : roomType}>
                    <legend className="sr-only">{roomTypeLabel(roomType)}</legend>
                    <p aria-hidden className="text-sm font-semibold text-foreground">{roomTypeLabel(roomType)}</p>
                    <BedFields
                      beds={bedsForRoomType(roomType)}
                      prefix={own ? "other:" : `${roomType}:`}
                      choices={own ? ["bed", "unit", "none"] : undefined}
                      onKind={own ? setOwnKind : undefined}
                      starts={own ? otherKind : UNIT_TYPE_OPTIONS.includes(roomType) ? "unit" : "bed"}
                    />
                    {/* Keyed by its ideas' kind, not its name: what was typed stays while the name changes. */}
                    <ItemsField ideas={own && otherKind === "none" ? SPACE_ITEM_IDEAS : ROOM_ITEM_IDEAS} name={`${own ? "other:" : `${roomType}:`}items`} />
                  </fieldset>
                );
              })}
            </div>
          ) : null}
          <DialogFooter>
            <Button disabled={busy || !names.length || tooLong} type="submit">
              {busy
                ? "Adding…"
                : names.length === 0
                  ? "Pick a room type"
                  : names.length === 1
                    ? `Add ${roomTypeLabel(names[0])}`
                    : `Add ${names.length} room types`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Room photos on the Hostel Profile's Photos section, one block per room type,
 * so the whole public gallery is in one place. Same profile read and the same
 * dialog as the Rooms & Beds screen, so the two can never disagree.
 */
export function RoomPhotosSection() {
  const profile = usePortalResource<HostelProfile>(
    hostelAdminEndpoints.profile,
    { errorMessage: "Could not load room types." },
  );
  const { open: openViewer } = useMediaViewer();
  const [photosFor, setPhotosFor] = useState<string | null>(null);
  const photos = profile.data?.hostel.photos ?? [];
  const types = [...(profile.data?.hostel.roomConfigurations ?? []), ...(profile.data?.hostel.sharedSpaces ?? []).map((space) => ({ roomType: space.name }))];

  if (!profile.data) return null;

  return (
    <>
      {types.length === 0 ? (
        <div className="py-3.5">
          <h3 className="text-sm font-medium text-foreground">Room photos</h3>
          <p className="mt-1 text-sm text-muted-foreground">Add a room type on Rooms &amp; Beds first.</p>
        </div>
      ) : null}
      {types.map((config) => {
        const own = photosOfKind(photos, "ROOM", config.roomType);

        return (
          <div className="border-b border-border/60 py-3.5 last:border-b-0" key={config.roomType}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-medium text-foreground">
                {roomTypeLabel(config.roomType)} photos{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  {own.length}/{ROOM_PHOTO_LIMIT}
                </span>
              </h3>
              <button
                className="inline-flex items-center gap-2 rounded-md border border-role-admin px-3 py-1.5 text-xs font-semibold text-role-admin transition hover:bg-role-admin/10"
                onClick={() => setPhotosFor(config.roomType)}
                type="button"
              >
                <ImagePlus className="size-4" />
                {own.length ? "Manage photos" : "Add photos"}
              </button>
            </div>
            {own.length === 0 ? (
              <p className="text-sm text-muted-foreground">No photos yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {own.map((photo, index) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    alt={photo.alt || roomTypeLabel(config.roomType)}
                    className="h-28 w-full cursor-zoom-in rounded-lg border border-border object-cover"
                    key={photo.id ?? photo.url}
                    onClick={() => openViewer(own.map((item) => ({ src: item.url ?? "", title: roomTypeLabel(config.roomType) })), index)}
                    src={photo.url}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {photosFor ? (
        <RoomPhotosDialog
          onChanged={() => void profile.refreshAsync()}
          onClose={() => setPhotosFor(null)}
          photos={photosOfKind(photos, "ROOM", photosFor)}
          roomType={photosFor}
        />
      ) : null}
    </>
  );
}

/** Up to ten photos a visitor sees when they open this room type. */
function RoomPhotosDialog({
  onChanged,
  onClose,
  photos,
  roomType,
}: {
  onChanged: () => void;
  onClose: () => void;
  photos: HostelPhoto[];
  roomType: string;
}) {
  const { open: openViewer } = useMediaViewer();
  const [uploading, setUploading] = useState(0);
  const [deleting, setDeleting] = useState<string[]>([]);
  const free = ROOM_PHOTO_LIMIT - photos.length - uploading;

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []).slice(0, Math.max(free, 0));
    event.currentTarget.value = "";
    if (files.length === 0) return;

    setUploading(files.length);

    try {
      for (const file of files) {
        const [outcome] = await uploadFiles([file], {
          accessLevel: "PUBLIC",
          kind: "image",
          label: `${roomType} photo`,
          scope: `room-photos:${roomType}`,
          silent: true,
        });

        if (outcome?.ok && outcome.result.assetId) {
          await browserApi(`${hostelAdminEndpoints.profile}/photos`, {
            body: JSON.stringify({
              alt: roomType,
              fileAssetId: outcome.result.assetId,
              kind: "ROOM",
              roomType,
              url: `/api/v1/files/${outcome.result.assetId}/url`,
            }),
            method: "POST",
          });
        }

        setUploading((count) => count - 1);
        onChanged();
      }
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Upload failed" });
    } finally {
      setUploading(0);
    }
  }

  async function remove(photoId?: string) {
    if (!photoId) return;
    setDeleting((current) => [...current, photoId]);

    try {
      await browserApi(`${hostelAdminEndpoints.profile}/photos/${photoId}`, { method: "DELETE" });
      onChanged();
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not removed" });
    } finally {
      setDeleting((current) => current.filter((id) => id !== photoId));
    }
  }

  return (
    <Dialog onOpenChange={(open) => (open ? null : onClose())} open>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{roomTypeLabel(roomType)} photos</DialogTitle>
          <DialogDescription>
            {photos.length} of {ROOM_PHOTO_LIMIT}. Visitors see these on your public page.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((photo, index) => (
            <div className="group/photo relative" key={photo.id ?? photo.url}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt={photo.alt || `${roomType} photo`}
                className={cn("aspect-[4/3] w-full cursor-zoom-in rounded-xl object-cover", photo.id && deleting.includes(photo.id) && "blur-[2px]")}
                onClick={() => openViewer(photos.map((item) => ({ src: item.url ?? "", title: roomType })), index)}
                src={photo.url}
              />
              <Button
                aria-label="Remove photo"
                className="absolute right-1.5 top-1.5 size-7 opacity-0 transition group-hover/photo:opacity-100"
                onClick={() => void remove(photo.id)}
                size="icon"
                type="button"
                variant="destructive"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
          {Array.from({ length: uploading }, (_, index) => (
            <div className="flex aspect-[4/3] items-center justify-center rounded-xl bg-muted" key={`up-${index}`}>
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ))}
          {free > 0 ? (
            <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-border text-xs font-semibold text-muted-foreground transition hover:border-brand-teal hover:text-brand-teal">
              <Glyph className="size-6" name="image-add" />
              Add
              <input accept={acceptAttribute("image")} className="hidden" multiple onChange={(event) => void upload(event)} type="file" />
            </label>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
