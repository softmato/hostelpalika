"use client";

import { bsDaysInMonth, bsMonthName, formatBsDate, fromBs, toBs, type BsDate } from "@hostel/shared/calendar/bs";
import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { useEffect, useMemo, useState } from "react";

import { ADMISSION_FORMS_URL, type AdmissionForm } from "@/app/_components/admission-forms-panel";
import { useConfirm } from "@/app/_components/confirm-dialog";
import { InitialsAvatar } from "@/app/_components/portal-dashboard-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useAvailableRoomTypes } from "@/hooks/use-hostel-admin";
import { browserApi } from "@/lib/browser-api";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { detailsContacts } from "@/lib/residents/resident-details-form";
import type { JoinRequestView } from "@/lib/residents/resident.types";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

/**
 * Everyone who filled the hostel's one form (and the join requests still waiting
 * from the old join link), in one list. **Check** opens their card: the staff
 * decide new or already living here, the room, and every rupee — the person's
 * own form never sets money (owner, 2026-12-16).
 */

const REQUESTS_URL = "/api/v1/hostel-admin/residents/join-requests";
const ROOMS_URL = "/api/v1/hostel-admin/rooms";

type Submitted =
  | { at: string; form: AdmissionForm; id: string; kind: "form" }
  | { at: string; id: string; kind: "request"; request: JoinRequestView };

type Quote = {
  admissionFee: number;
  admissionPayable: number;
  depositAmount: number;
  firstMonth: { amount: number; dayRange: string | null } | null;
  formFee?: number;
  monthlyRent: number | null;
  rentDue?: { amount: number; dayRange: string | null; label: string; period: string; prorated: boolean }[];
  standard?: { admissionFee: number; depositAmount: number; formFee: number; monthlyRent: number | null };
};

type RoomLayout = {
  rooms: { beds: number; floor: number; free: number; id: string; number: string; roomType: string }[];
  tracking: boolean;
};

const rs = (value: number) => `Rs ${value.toLocaleString("en-IN")}`;
const nameOf = (item: Submitted) =>
  item.kind === "form" ? `${item.form.firstName} ${item.form.lastName}`.trim() : item.request.fullName;

export function SubmittedPanel() {
  const forms = usePortalResource<{ forms: AdmissionForm[] }>(ADMISSION_FORMS_URL);
  const requests = usePortalResource<{ requests: JoinRequestView[] }>(REQUESTS_URL);
  const [checking, setChecking] = useState<Submitted | null>(null);
  const items = useMemo<Submitted[]>(
    () =>
      [
        ...(forms.data?.forms ?? []).map((form) => ({ at: form.submittedAt, form, id: form.id, kind: "form" as const })),
        ...(requests.data?.requests ?? [])
          .filter((request) => request.status === "PENDING")
          .map((request) => ({ at: request.sentAt, id: request.id, kind: "request" as const, request })),
      ].sort((left, right) => right.at.localeCompare(left.at)),
    [forms.data, requests.data],
  );

  if (items.length === 0) return null;

  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-sm font-bold text-foreground">Just submitted · {items.length}</h2>
        <p className="sr-only">People who filled your form. Check each one to add them.</p>
      </div>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => {
          const livesHere = item.kind === "request" || Boolean(item.form.livesHere);
          const name = nameOf(item);

          return (
            <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3" key={`${item.kind}-${item.id}`}>
              <InitialsAvatar image={item.kind === "form" ? item.form.photo : null} name={name} size="md" tone="admin" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-foreground">
                  {name}
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold",
                      livesHere ? "bg-muted text-foreground" : "bg-brand-teal-soft text-brand-teal",
                    )}
                  >
                    {livesHere ? "Lives here" : "New"}
                  </span>
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {[item.kind === "form" ? item.form.phone : item.request.phone, formatBsDate(new Date(item.at))]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Button onClick={() => setChecking(item)} size="sm">
                Check
              </Button>
            </div>
          );
        })}
      </div>
      {checking ? <CheckDialog item={checking} onClose={() => setChecking(null)} /> : null}
    </section>
  );
}

/** Three selects for a Bikram Sambat day: the hostel thinks in BS months. */
function BsDayPicker({ onChange, value }: { onChange: (value: BsDate) => void; value: BsDate }) {
  const thisYear = toBs(new Date()).year;
  const days = bsDaysInMonth(value.year, value.month);
  const select = "h-10 rounded-lg border border-border bg-background px-2 text-sm";

  return (
    <div className="grid grid-cols-[1fr_1.4fr_1fr] gap-2">
      <select
        aria-label="Year"
        className={select}
        onChange={(event) => onChange({ ...value, year: Number(event.target.value) })}
        value={value.year}
      >
        {[thisYear - 1, thisYear].map((year) => (
          <option key={year} value={year}>
            {year}
          </option>
        ))}
      </select>
      <select
        aria-label="Month"
        className={select}
        onChange={(event) => {
          const month = Number(event.target.value);
          onChange({ ...value, day: Math.min(value.day, bsDaysInMonth(value.year, month)), month });
        }}
        value={value.month}
      >
        {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
          <option key={month} value={month}>
            {bsMonthName(month)}
          </option>
        ))}
      </select>
      <select
        aria-label="Day"
        className={select}
        onChange={(event) => onChange({ ...value, day: Number(event.target.value) })}
        value={Math.min(value.day, days)}
      >
        {Array.from({ length: days }, (_, index) => index + 1).map((day) => (
          <option key={day} value={day}>
            {day}
          </option>
        ))}
      </select>
    </div>
  );
}

const isoDay = (bs: BsDate) => fromBs(bs).toISOString().slice(0, 10);
const amount = (text: string) => (text.trim() === "" ? undefined : Math.max(0, Math.round(Number(text) || 0)));

function CheckDialog({ item, onClose }: { item: Submitted; onClose: () => void }) {
  const isForm = item.kind === "form";
  // The whole form — details and documents — not the list row.
  const full = usePortalResource<AdmissionForm>(isForm ? `${ADMISSION_FORMS_URL}/${encodeURIComponent(item.id)}` : null);
  const roomTypes = useAvailableRoomTypes();
  const layout = usePortalResource<RoomLayout>(ROOMS_URL);
  const invalidate = useInvalidateResources();
  const { confirm, confirmDialog } = useConfirm();
  const today = toBs(new Date());

  const [existing, setExisting] = useState(item.kind === "request" || Boolean(item.kind === "form" && item.form.livesHere));
  const [roomType, setRoomType] = useState(item.kind === "request" ? item.request.roomType : "");
  const [roomId, setRoomId] = useState("");
  const [rent, setRent] = useState("");
  const [reason, setReason] = useState("");
  const [moveIn, setMoveIn] = useState<BsDate>(today);
  const [paidThrough, setPaidThrough] = useState<BsDate>(today);
  const [deposit, setDeposit] = useState(item.kind === "request" ? String(item.request.depositPaid) : "");
  const [billDeposit, setBillDeposit] = useState(!existing);
  const [admission, setAdmission] = useState(existing ? "0" : "");
  const [sendBack, setSendBack] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function switchExisting(next: boolean) {
    setExisting(next);
    // Someone already living here paid their deposit and admission before: recorded, not billed.
    setBillDeposit(!next);
    setAdmission(next ? "0" : "");
  }

  const rooms = (layout.data?.tracking ? layout.data.rooms : []).filter((room) => room.roomType === roomType);
  const query = useDebounced(
    roomType
      ? `/api/v1/hostel-admin/residents/intake-quote?${new URLSearchParams(
          Object.entries({
            admissionFee: amount(admission),
            depositAmount: amount(deposit),
            monthlyFee: amount(rent),
            roomType,
            ...(existing ? { paidThrough: isoDay(paidThrough) } : { moveInDate: isoDay(moveIn) }),
          }).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])),
        )}`
      : null,
  );
  const quote = usePortalResource<{ quote: Quote }>(query).data?.quote ?? null;

  const lines: [string, number][] = quote
    ? existing
      ? [
          ...(quote.rentDue ?? []).map((month) => [`Rent · ${month.dayRange ?? month.label}`, month.amount] as [string, number]),
          ["Admission fee", quote.admissionFee],
          ...(billDeposit ? [["Security deposit", quote.depositAmount] as [string, number]] : []),
        ]
      : [
          ["Admission fee", quote.admissionPayable],
          ["Form fee", quote.formFee ?? 0],
          ...(billDeposit ? [["Security deposit", quote.depositAmount] as [string, number]] : []),
          ...(quote.firstMonth ? [[`Rent · ${quote.firstMonth.dayRange ?? "first month"}`, quote.firstMonth.amount] as [string, number]] : []),
        ]
    : [];
  // Fill what the rate card already knows, once per room type; staff can still edit it.
  const standard = quote?.standard;
  useEffect(() => {
    if (!standard) return;
    if (standard.monthlyRent != null) setRent((value) => value || String(standard.monthlyRent));
    setDeposit((value) => value || String(standard.depositAmount));
    if (!existing) setAdmission((value) => value || String(standard.admissionFee));
  }, [standard, existing]);
  // A different room type has its own rate: let the card fill it again.
  useEffect(() => setRent(""), [roomType]);

  const shown = lines.filter(([, value]) => value > 0);
  const total = shown.reduce((sum, [, value]) => sum + value, 0);
  const changed =
    quote?.standard &&
    ((amount(rent) !== undefined && amount(rent) !== quote.standard.monthlyRent) ||
      (!existing && amount(admission) !== undefined && amount(admission) !== quote.standard.admissionFee) ||
      (amount(deposit) !== undefined && amount(deposit) !== quote.standard.depositAmount));
  const name = nameOf(item);
  const form = item.kind === "form" ? full.data ?? item.form : null;

  async function add() {
    setError("");
    if (!roomType) return setError("Pick a room type.");
    if (rooms.length && !roomId) return setError("Pick their room.");
    if (!quote) return setError("Wait for the bill to load.");
    if (changed && reason.trim().length < 3) return setError("Say why the amount is different.");
    if (isForm && !full.data) return setError("Their form is still loading.");

    const room = rooms.find((entry) => entry.id === roomId);
    const terms = existing
      ? {
          admissionFee: quote.admissionFee,
          billDeposit,
          feeReason: reason.trim() || undefined,
          paidThrough: isoDay(paidThrough),
          // Only a rent that differs from the rate card is an override (and needs a reason).
          rentOverride: amount(rent) !== quote.standard?.monthlyRent ? amount(rent) ?? null : null,
        }
      : null;

    setBusy(true);

    try {
      if (item.kind === "request") {
        await browserApi(`${REQUESTS_URL}/${item.id}`, {
          body: JSON.stringify({ action: "add", depositPaid: quote.depositAmount, roomNumber: room?.number, roomType, ...terms }),
          method: "POST",
        });
      } else if (existing && form) {
        await browserApi("/api/v1/hostel-admin/residents/existing/one", {
          body: JSON.stringify({
            admissionFormId: form.id,
            depositPaid: quote.depositAmount,
            details: form.details ?? undefined,
            email: form.email,
            fullName: name,
            phone: form.phone,
            roomNumber: room?.number ?? "",
            roomType,
            ...terms,
          }),
          method: "POST",
        });
      } else if (form) {
        const created = await browserApi<{ resident: { id: string } }>("/api/v1/hostel-admin/residents", {
          body: JSON.stringify({
            admissionFee: changed ? amount(admission) : undefined,
            admissionFormId: form.id,
            billDeposit,
            depositAmount: changed ? amount(deposit) : undefined,
            details: form.details ?? undefined,
            email: form.email || undefined,
            feeReason: changed ? reason.trim() : undefined,
            firstName: form.firstName,
            lastName: form.lastName,
            monthlyFee: changed ? amount(rent) : undefined,
            moveInDate: isoDay(moveIn),
            phone: form.phone,
            residentType: form.residentType,
            roomId: roomId || undefined,
            roomType,
          }),
          method: "POST",
        });
        // Their family and local guardian from the form, as the register screen writes them.
        const { emergencyContact, guardians } = detailsContacts(form.details);
        const base = `/api/v1/hostel-admin/residents/${created.resident.id}`;

        await Promise.allSettled([
          ...guardians.map((guardian) => browserApi(`${base}/guardians`, { body: JSON.stringify(guardian), method: "POST" })),
          ...(emergencyContact
            ? [browserApi(`${base}/emergency-contacts`, { body: JSON.stringify(emergencyContact), method: "POST" })]
            : []),
        ]);
      }

      toast.success({ description: total ? `Billed ${rs(total)}` : "Nothing billed", title: `${name} added` });
      invalidate(`${ADMISSION_FORMS_URL}*`, `${REQUESTS_URL}*`, "/api/v1/hostel-admin/residents*", `${ROOMS_URL}*`);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Not added.");
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    if (item.kind === "request") {
      if (sendBack.trim().length < 3) return setError("Say what they need to fix.");
    } else {
      const ok = await confirm({
        actionLabel: "Decline",
        description: "Their form leaves this list. They can fill the form again.",
        title: `Decline ${name}?`,
        tone: "destructive",
      });
      if (!ok) return;
    }

    setBusy(true);

    try {
      await (item.kind === "request"
        ? browserApi(`${REQUESTS_URL}/${item.id}`, {
            body: JSON.stringify({ action: "reject", reason: sendBack.trim() }),
            method: "POST",
          })
        : browserApi(`${ADMISSION_FORMS_URL}/${encodeURIComponent(item.id)}`, { method: "DELETE" }));
      invalidate(`${ADMISSION_FORMS_URL}*`, `${REQUESTS_URL}*`);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Not done.");
    } finally {
      setBusy(false);
    }
  }

  const input = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-brand-teal";

  return (
    <Dialog onOpenChange={(next) => (next ? null : onClose())} open>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        {confirmDialog}
        <DialogHeader>
          <div className="flex items-center gap-3">
            <InitialsAvatar image={form?.photo ?? null} name={name} size="md" tone="admin" />
            <div className="min-w-0">
              <DialogTitle className="truncate">{name}</DialogTitle>
              <DialogDescription className="truncate">
                {[item.kind === "form" ? item.form.phone : item.request.phone, form?.email || (item.kind === "request" ? item.request.email : "")]
                  .filter(Boolean)
                  .join(" · ")}
                {form?.roomNote ? ` · says room ${form.roomNote}` : ""}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4">
          <label className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2.5">
            <span>
              <span className="block text-sm font-semibold">Already lives here</span>
              <span className="block text-xs text-muted-foreground">
                {item.kind === "request" ? "Sent from the old join link" : existing ? "Deposit and admission were paid before" : "New resident"}
              </span>
            </span>
            <Switch checked={existing} disabled={item.kind === "request"} label="Already lives here" onChange={switchExisting} />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Room type</span>
              <select className={input} onChange={(event) => (setRoomType(event.target.value), setRoomId(""))} value={roomType}>
                <option value="">Pick</option>
                {(roomTypes.data?.roomTypes ?? []).map((option) => (
                  <option key={option.roomType} value={option.roomType}>
                    {roomTypeLabel(option.roomType)} · {option.vacantBeds} free
                  </option>
                ))}
                {roomType && !(roomTypes.data?.roomTypes ?? []).some((option) => option.roomType === roomType) ? (
                  <option value={roomType}>{roomTypeLabel(roomType)}</option>
                ) : null}
              </select>
            </label>
            {rooms.length ? (
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Room</span>
                <select className={input} onChange={(event) => setRoomId(event.target.value)} value={roomId}>
                  <option value="">Pick</option>
                  {rooms.map((room) => (
                    <option disabled={room.free <= 0} key={room.id} value={room.id}>
                      {room.number} · {room.free > 0 ? `${room.free} free` : "full"}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          <div className="space-y-1">
            <span className="text-xs font-semibold">{existing ? "Rent paid up to" : "Moves in"}</span>
            {existing ? <BsDayPicker onChange={setPaidThrough} value={paidThrough} /> : <BsDayPicker onChange={setMoveIn} value={moveIn} />}
            {existing ? (
              <p className="text-xs text-muted-foreground">
                The rest of the month after this day is billed now, then rent every month on your bill day. Paid to the 15th → the 16th to month end is on the first bill below.
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Rent / month</span>
              <input
                className={input}
                inputMode="numeric"
                onChange={(event) => setRent(event.target.value.replace(/\D/g, ""))}
                placeholder={quote?.standard?.monthlyRent != null ? String(quote.standard.monthlyRent) : "Rate card"}
                value={rent}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Deposit</span>
              <input
                className={input}
                inputMode="numeric"
                onChange={(event) => setDeposit(event.target.value.replace(/\D/g, ""))}
                placeholder={quote?.standard ? String(quote.standard.depositAmount) : ""}
                value={deposit}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Admission fee</span>
              <input
                className={input}
                inputMode="numeric"
                onChange={(event) => setAdmission(event.target.value.replace(/\D/g, ""))}
                placeholder={quote?.standard ? String(quote.standard.admissionFee) : ""}
                value={admission}
              />
            </label>
          </div>

          <label className="flex items-center justify-between gap-3">
            <span className="text-sm">
              Put the deposit on the bill
              <span className="block text-xs text-muted-foreground">
                {billDeposit ? "Billed now" : "Only recorded as collected"}
              </span>
            </span>
            <Switch checked={billDeposit} label="Put the deposit on the bill" onChange={setBillDeposit} />
          </label>

          {changed ? (
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Why is the amount different?</span>
              <input className={input} maxLength={120} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Relative, old rate" value={reason} />
            </label>
          ) : null}

          <div className="rounded-xl border border-border p-3">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">First bill</p>
            {!roomType ? (
              <p className="text-sm text-muted-foreground">Pick a room type.</p>
            ) : !quote ? (
              <p className="text-sm text-muted-foreground">Working it out…</p>
            ) : (
              <dl className="space-y-1 text-sm">
                {shown.map(([label, value]) => (
                  <div className="flex justify-between gap-3" key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium tabular-nums">{rs(value)}</dd>
                  </div>
                ))}
                {!billDeposit && quote.depositAmount > 0 ? (
                  <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                    <dt>Deposit recorded, not billed</dt>
                    <dd className="tabular-nums">{rs(quote.depositAmount)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-3 border-t border-border pt-1 font-bold">
                  <dt>Total</dt>
                  <dd className="tabular-nums">{rs(total)}</dd>
                </div>
              </dl>
            )}
          </div>

          {item.kind === "request" ? (
            <input
              className={input}
              maxLength={300}
              onChange={(event) => setSendBack(event.target.value)}
              placeholder="To send back: what should they fix?"
              value={sendBack}
            />
          ) : null}

          {error ? <p className="text-sm font-medium text-destructive">{error}</p> : null}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button disabled={busy} onClick={() => void decline()} variant="ghost">
              {item.kind === "request" ? "Send back" : "Decline"}
            </Button>
            <Button disabled={busy || !quote} onClick={() => void add()}>
              {busy ? "Adding…" : total ? `Add · bill ${rs(total)}` : "Add · nothing billed"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The quote follows typing, a moment behind it. */
function useDebounced<T>(value: T, ms = 300) {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);

  return settled;
}
