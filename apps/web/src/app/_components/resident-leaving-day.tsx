"use client";

import { formatHostelDate, hostelDayParts } from "@hostel/shared/calendar/bs";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { useInvalidateResources } from "@/lib/portal-query";
import { toast } from "@/stores/toast-store";

/** `YYYY-MM-DD` in Nepal, a number of days from today. */
function dayFromToday(days: number) {
  const { day, month, year } = hostelDayParts(new Date(Date.now() + days * 86_400_000));

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * The day a resident will leave, set by staff ahead of time — the app's "Leaving
 * day" (`move-out-sheet`). Today or earlier is a check-out, made from Move out.
 */
export function ResidentLeavingDay({ leavingOn, reason, residentId }: { leavingOn: string | null; reason?: string | null; residentId: string }) {
  const invalidate = useInvalidateResources();
  const [picking, setPicking] = useState(false);
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(date: string | null) {
    setBusy(true);
    try {
      await browserApi(`${hostelAdminEndpoints.residents}/${residentId}/leaving`, { body: JSON.stringify({ date }), method: "PATCH" });
      toast.success(date ? "Leaving day set" : "Leaving day cleared");
      invalidate(`${hostelAdminEndpoints.residents}*`);
      setPicking(false);
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not saved" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <dt className="text-muted-foreground">Leaving on</dt>
      <dd className="flex flex-wrap items-center justify-end gap-2 font-medium text-foreground">
        {picking ? (
          <form
            className="flex flex-wrap items-center justify-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void save(day);
            }}
          >
            <input
              aria-label="Leaving day"
              autoFocus
              className="h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"
              min={dayFromToday(1)}
              onChange={(event) => setDay(event.target.value)}
              required
              type="date"
              value={day}
            />
            {day ? <span className="text-xs font-normal text-muted-foreground">{formatHostelDate(`${day}T12:00:00+05:45`)}</span> : null}
            <Button disabled={busy} onClick={() => setPicking(false)} size="sm" type="button" variant="outline">
              Cancel
            </Button>
            <Button disabled={busy} size="sm" type="submit">
              Save
            </Button>
          </form>
        ) : (
          <>
            <span>
              {leavingOn ? formatHostelDate(leavingOn) : "Not set"}
              {leavingOn && reason ? ` · ${reason}` : ""}
            </span>
            {leavingOn ? (
              <Button disabled={busy} onClick={() => void save(null)} size="sm" type="button" variant="outline">
                Staying
              </Button>
            ) : null}
            <Button
              disabled={busy}
              onClick={() => {
                setDay("");
                setPicking(true);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              {leavingOn ? "Change" : "Set"}
            </Button>
          </>
        )}
      </dd>
    </div>
  );
}
