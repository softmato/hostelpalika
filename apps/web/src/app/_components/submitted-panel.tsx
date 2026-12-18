"use client";

import { formatBsDate } from "@hostel/shared/calendar/bs";
import { useMemo, useState } from "react";

import { ADMISSION_FORMS_URL, type AdmissionForm } from "@/app/_components/admission-forms-panel";
import { useConfirm } from "@/app/_components/confirm-dialog";
import { InitialsAvatar } from "@/app/_components/portal-dashboard-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { detailsContacts } from "@/lib/residents/resident-details-form";
import type { JoinRequestView } from "@/lib/residents/resident.types";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

import { IntakeTermsFields, isoDay, rs, useIntakeTerms } from "./intake-terms";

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

function CheckDialog({ item, onClose }: { item: Submitted; onClose: () => void }) {
  const isForm = item.kind === "form";
  // The whole form — details and documents — not the list row.
  const full = usePortalResource<AdmissionForm>(isForm ? `${ADMISSION_FORMS_URL}/${encodeURIComponent(item.id)}` : null);
  const invalidate = useInvalidateResources();
  const { confirm, confirmDialog } = useConfirm();
  const t = useIntakeTerms({
    deposit: item.kind === "request" ? String(item.request.depositPaid) : "",
    existing: item.kind === "request" || Boolean(item.kind === "form" && item.form.livesHere),
    roomType: item.kind === "request" ? item.request.roomType : "",
  });
  const { admission, amount, billDeposit, changed, deposit, existing, moveIn, paidThrough, quote, reason, rent, roomId, roomType, rooms, total } = t;
  const [sendBack, setSendBack] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
            ...t.stayBody,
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
          <IntakeTermsFields
            existingHint={item.kind === "request" ? "Sent from the old join link" : undefined}
            lockExisting={item.kind === "request"}
            terms={t}
          />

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
