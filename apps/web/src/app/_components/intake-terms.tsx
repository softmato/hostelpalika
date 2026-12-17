"use client";

import { bsDaysInMonth, bsMonthName, fromBs, toBs, type BsDate } from "@hostel/shared/calendar/bs";
import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { dayFromKey } from "@hostel/shared/expenses/input";
import { useEffect, useState } from "react";

import { Switch } from "@/components/ui/switch";
import { useAvailableRoomTypes } from "@/hooks/use-hostel-admin";
import { usePortalResource } from "@/lib/portal-query";

/**
 * The money side of adding a resident — new or already living here, room,
 * dates, rent / deposit / admission and the first bill — shared by the Check
 * dialog (a submitted form) and the Register form, so the two read the same.
 */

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

export const rs = (value: number) => `Rs ${value.toLocaleString("en-IN")}`;
export const isoDay = (bs: BsDate) => fromBs(bs).toISOString().slice(0, 10);
const amount = (text: string) => (text.trim() === "" ? undefined : Math.max(0, Math.round(Number(text) || 0)));

/** The quote follows typing, a moment behind it. */
function useDebounced<T>(value: T, ms = 300) {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);

  return settled;
}

export function useIntakeTerms({ deposit: initialDeposit = "", existing: initialExisting = false, roomType: initialRoomType = "" } = {}) {
  const today = toBs(new Date());
  const roomTypes = useAvailableRoomTypes();
  const layout = usePortalResource<RoomLayout>("/api/v1/hostel-admin/rooms");

  const [existing, setExistingState] = useState(initialExisting);
  const [roomType, setRoomTypeState] = useState(initialRoomType);
  const [roomId, setRoomId] = useState("");
  const [rent, setRent] = useState("");
  const [reason, setReason] = useState("");
  const [moveIn, setMoveIn] = useState<BsDate>(today);
  const [paidThrough, setPaidThrough] = useState<BsDate>(today);
  const [deposit, setDeposit] = useState(initialDeposit);
  const [billDeposit, setBillDeposit] = useState(!initialExisting);
  const [admission, setAdmission] = useState(initialExisting ? "0" : "");

  function setExisting(next: boolean) {
    setExistingState(next);
    // Someone already living here paid their deposit and admission before: recorded, not billed.
    setBillDeposit(!next);
    setAdmission(next ? "0" : "");
  }

  function setRoomType(next: string) {
    setRoomTypeState(next);
    setRoomId("");
    // A different room type has its own rate: let the card fill it again.
    setRent("");
  }

  function reset() {
    setExistingState(false);
    setRoomTypeState("");
    setRoomId("");
    setRent("");
    setReason("");
    setMoveIn(toBs(new Date()));
    setPaidThrough(toBs(new Date()));
    setDeposit("");
    setBillDeposit(true);
    setAdmission("");
  }

  const rooms = (layout.data?.tracking ? layout.data.rooms : [])
    .filter((room) => room.roomType === roomType)
    .sort((left, right) => left.floor - right.floor || left.number.localeCompare(right.number));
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

  // Fill what the rate card already knows, once per room type; staff can still edit it.
  const standard = quote?.standard;
  const [filledFrom, setFilledFrom] = useState(standard);
  if (standard && standard !== filledFrom) {
    setFilledFrom(standard);
    if (standard.monthlyRent != null) setRent((value) => value || String(standard.monthlyRent));
    setDeposit((value) => value || String(standard.depositAmount));
    if (!existing) setAdmission((value) => value || String(standard.admissionFee));
  }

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
  const shown = lines.filter(([, value]) => value > 0);
  const total = shown.reduce((sum, [, value]) => sum + value, 0);
  const changed = Boolean(
    quote?.standard &&
      ((amount(rent) !== undefined && amount(rent) !== quote.standard.monthlyRent) ||
        (!existing && amount(admission) !== undefined && amount(admission) !== quote.standard.admissionFee) ||
        (amount(deposit) !== undefined && amount(deposit) !== quote.standard.depositAmount)),
  );

  return {
    admission, amount, billDeposit, changed, deposit, existing, moveIn, paidThrough, quote, reason, rent, reset,
    roomId, roomTypeOptions: roomTypes.data?.roomTypes ?? [], roomType, rooms, setAdmission, setBillDeposit, setDeposit,
    setExisting, setMoveIn, setPaidThrough, setReason, setRent, setRoomId, setRoomType, shown, total,
  };
}

export type IntakeTerms = ReturnType<typeof useIntakeTerms>;

/** Three selects for a Bikram Sambat day: the hostel thinks in BS months. */
function BsDayPicker({ onChange, value }: { onChange: (value: BsDate) => void; value: BsDate }) {
  const thisYear = toBs(new Date()).year;
  const days = bsDaysInMonth(value.year, value.month);
  const select = "h-10 rounded-lg border border-border bg-background px-2 text-sm";

  return (
    <div className="grid grid-cols-[1fr_1.4fr_1fr] gap-2">
      <select aria-label="Year" className={select} onChange={(event) => onChange({ ...value, year: Number(event.target.value) })} value={value.year}>
        {[thisYear - 1, thisYear, thisYear + 1].map((year) => (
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
      <select aria-label="Day" className={select} onChange={(event) => onChange({ ...value, day: Number(event.target.value) })} value={Math.min(value.day, days)}>
        {Array.from({ length: days }, (_, index) => index + 1).map((day) => (
          <option key={day} value={day}>
            {day}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Pick the day in BS or AD — whichever they know — and the other follows beside it. */
function DayInput({ onChange, value }: { onChange: (value: BsDate) => void; value: BsDate }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_auto_minmax(0,0.8fr)] sm:items-center">
      <div>
        <span className="mb-1 block text-[11px] font-semibold text-muted-foreground">BS</span>
        <BsDayPicker onChange={onChange} value={value} />
      </div>
      <span aria-hidden className="hidden pt-5 text-muted-foreground sm:block">⇄</span>
      <label className="block">
        <span className="mb-1 block text-[11px] font-semibold text-muted-foreground">AD</span>
        <input
          className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-brand-teal"
          onChange={(event) => {
            const day = dayFromKey(event.target.value);
            if (day) onChange(toBs(day));
          }}
          type="date"
          value={isoDay(value)}
        />
      </label>
    </div>
  );
}

const input = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-brand-teal";

function SwitchRow({ checked, hint, label, lock, onChange }: { checked: boolean; hint: string; label: string; lock?: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} disabled={lock} label={label} onChange={onChange} />
    </label>
  );
}

export function IntakeTermsFields({ existingHint, lockExisting, terms: t }: { existingHint?: string; lockExisting?: boolean; terms: IntakeTerms }) {
  const { quote } = t;

  return (
    <div className="space-y-4">
      <SwitchRow
        checked={t.existing}
        hint={existingHint ?? (t.existing ? "Deposit and admission were paid before" : "New resident")}
        label="Already lives here"
        lock={lockExisting}
        onChange={t.setExisting}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Room type</span>
          <select className={input} onChange={(event) => t.setRoomType(event.target.value)} value={t.roomType}>
            <option value="">{t.roomTypeOptions.length ? "Pick" : "No free beds"}</option>
            {t.roomTypeOptions.map((option) => (
              <option key={option.roomType} value={option.roomType}>
                {roomTypeLabel(option.roomType)} · {option.vacantBeds} free
              </option>
            ))}
            {t.roomType && !t.roomTypeOptions.some((option) => option.roomType === t.roomType) ? (
              <option value={t.roomType}>{roomTypeLabel(t.roomType)}</option>
            ) : null}
          </select>
        </label>
        {t.rooms.length ? (
          <label className="block space-y-1">
            <span className="text-xs font-semibold">Room</span>
            <select className={input} onChange={(event) => t.setRoomId(event.target.value)} value={t.roomId}>
              <option value="">Pick</option>
              {t.rooms.map((room) => (
                <option disabled={room.free <= 0} key={room.id} value={room.id}>
                  {room.number} · {room.free > 0 ? `${room.free} free` : "full"}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="space-y-1">
        <span className="text-xs font-semibold">{t.existing ? "Rent paid up to" : "Moves in"}</span>
        {t.existing ? <DayInput onChange={t.setPaidThrough} value={t.paidThrough} /> : <DayInput onChange={t.setMoveIn} value={t.moveIn} />}
        {!t.existing ? (
          <p className="text-xs text-muted-foreground">A later day keeps them in To check in; rent starts that day.</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            The rest of the month after this day is billed now, then rent every month on your bill day. Paid to the 15th → the 16th to month end is on the first bill below.
          </p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {(
          [
            ["Rent / month", t.rent, t.setRent, quote?.standard?.monthlyRent != null ? String(quote.standard.monthlyRent) : "Rate card"],
            ["Deposit", t.deposit, t.setDeposit, quote?.standard ? String(quote.standard.depositAmount) : ""],
            ["Admission fee", t.admission, t.setAdmission, quote?.standard ? String(quote.standard.admissionFee) : ""],
          ] as const
        ).map(([label, value, set, placeholder]) => (
          <label className="block space-y-1" key={label}>
            <span className="text-xs font-semibold">{label}</span>
            <input className={input} inputMode="numeric" onChange={(event) => set(event.target.value.replace(/\D/g, ""))} placeholder={placeholder} value={value} />
          </label>
        ))}
      </div>

      <SwitchRow
        checked={t.billDeposit}
        hint={t.billDeposit ? "Billed now" : "Only recorded as collected"}
        label="Put the deposit on the bill"
        onChange={t.setBillDeposit}
      />

      {t.changed ? (
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Why is the amount different?</span>
          <input className={input} maxLength={120} onChange={(event) => t.setReason(event.target.value)} placeholder="e.g. Relative, old rate" value={t.reason} />
        </label>
      ) : null}

      <div className="rounded-xl border border-border p-3">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">First bill</p>
        {!t.roomType ? (
          <p className="text-sm text-muted-foreground">Pick a room type.</p>
        ) : !quote ? (
          <p className="text-sm text-muted-foreground">Working it out…</p>
        ) : (
          <dl className="space-y-1 text-sm">
            {t.shown.map(([label, value]) => (
              <div className="flex justify-between gap-3" key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">{rs(value)}</dd>
              </div>
            ))}
            {!t.billDeposit && quote.depositAmount > 0 ? (
              <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                <dt>Deposit recorded, not billed</dt>
                <dd className="tabular-nums">{rs(quote.depositAmount)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3 border-t border-border pt-1 font-bold">
              <dt>Total</dt>
              <dd className="tabular-nums">{rs(t.total)}</dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}
