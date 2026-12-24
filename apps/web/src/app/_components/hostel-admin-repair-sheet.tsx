"use client";

import { formatHostelDateTime, hostelToday } from "@hostel/shared/calendar/bs";
import { type FormEvent, type ReactNode, useState } from "react";

import { Chip, type ChipTone } from "@/app/_components/hostel-admin-page-ui";
import { DetailField } from "@/app/_components/portal-dashboard-ui";
import { Input, Select, TextArea } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { apiUrl } from "@/lib/api-url";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { providerRoleLabel } from "@/lib/maintenance-role-suggest";
import { toast } from "@/stores/toast-store";

import type { MaintenanceRequest, ServiceProvider } from "./portal-shared";

const STATUSES = ["CONTACTED", "SCHEDULED", "COMPLETED", "CANCELLED"];
const NEXT: Record<string, string> = { CONTACTED: "SCHEDULED", PENDING: "CONTACTED", SCHEDULED: "COMPLETED" };

function words(value: string) {
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One repair: who is on it, where it has got to, and the notes left along the way. */
export function RepairSheet({
  onChanged,
  onClose,
  providers,
  request,
  tone,
}: {
  onChanged: () => void;
  onClose: () => void;
  providers: ServiceProvider[];
  request: MaintenanceRequest | null;
  tone: ChipTone;
}) {
  return (
    <Sheet onOpenChange={(open) => (open ? undefined : onClose())} open={request !== null}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-lg" side="right">
        <SheetHeader className="border-b border-border/60 p-4 pr-12">
          <SheetTitle className="text-base leading-snug">{request?.title}</SheetTitle>
          <SheetDescription>
            {[request ? words(request.category) : null, request?.location].filter(Boolean).join(" · ")}
          </SheetDescription>
        </SheetHeader>
        {request ? <RepairBody key={request.id} onChanged={onChanged} providers={providers} request={request} tone={tone} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Block({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="space-y-3 border-t border-border/60 pt-4">
      <h3 className="text-[15px] font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

function RepairBody({
  onChanged,
  providers,
  request,
  tone,
}: {
  onChanged: () => void;
  providers: ServiceProvider[];
  request: MaintenanceRequest;
  tone: ChipTone;
}) {
  const [status, setStatus] = useState(NEXT[request.status] ?? request.status);
  const [scheduledOn, setScheduledOn] = useState("");
  const [note, setNote] = useState("");
  const [cost, setCost] = useState(request.costNote ?? "");
  const [comment, setComment] = useState("");
  const [forProvider, setForProvider] = useState(false);
  const [busy, setBusy] = useState("");
  const provider = providers.find((row) => row.id === request.providerId);
  const closed = request.status === "COMPLETED" || request.status === "CANCELLED";

  const send = async (key: string, path: string, method: "PATCH" | "POST", body: Record<string, unknown>, done: string) => {
    setBusy(key);
    try {
      await browserApi(`${hostelAdminEndpoints.maintenanceRequests}/${request.id}/${path}`, { body: JSON.stringify(body), method });
      toast.success(done);
      onChanged();
      return true;
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not saved" });
      return false;
    } finally {
      setBusy("");
    }
  };

  const saveStatus = async (event: FormEvent) => {
    event.preventDefault();
    if (
      await send(
        "status",
        "status",
        "PATCH",
        {
          costNote: cost.trim() || undefined,
          note: note.trim() || undefined,
          scheduledFor: status === "SCHEDULED" && scheduledOn ? new Date(`${scheduledOn}T09:00:00+05:45`).toISOString() : undefined,
          status,
        },
        `Marked ${words(status).toLowerCase()}`,
      )
    ) {
      setNote("");
    }
  };

  const addNote = async (event: FormEvent) => {
    event.preventDefault();
    if (
      comment.trim() &&
      (await send(
        "comment",
        "comment",
        "POST",
        { message: comment.trim(), visibility: forProvider ? "PROVIDER_NOTE" : "INTERNAL" },
        forProvider ? "Note left for the provider" : "Note added",
      ))
    ) {
      setComment("");
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap gap-1.5">
        <Chip tone={tone}>{words(request.status)}</Chip>
        <Chip glyph="flag" tone={request.priority === "URGENT" ? "warn" : "neutral"}>{words(request.priority)}</Chip>
      </div>
      {request.description ? <p className="text-sm leading-relaxed text-foreground">{request.description}</p> : null}
      {request.voiceNoteAssetId ? (
        <audio className="w-full" controls preload="none" src={apiUrl(`/api/v1/files/${request.voiceNoteAssetId}/url`)}>
          Your browser cannot play this recording.
        </audio>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <DetailField label="Raised" value={formatHostelDateTime(request.createdAt)} />
        {request.scheduledFor ? <DetailField label="Coming on" value={formatHostelDateTime(request.scheduledFor)} /> : null}
        {request.costNote ? <DetailField label="Cost" value={request.costNote} /> : null}
      </div>

      <Block title="Provider">
        {provider ? (
          <p className="text-sm text-foreground">
            {provider.fullName} · {providerRoleLabel(provider.category)} ·{" "}
            <a className="font-medium text-role-admin underline-offset-4 hover:underline" href={`tel:${provider.phone}`}>{provider.phone}</a>
          </p>
        ) : null}
        {closed ? null : providers.length > 0 ? (
          <Select
            label={provider ? "Change provider" : "Assign a provider"}
            name="provider"
            onChange={(event) => {
              const providerId = event.target.value;
              if (providerId && providerId !== request.providerId) void send("provider", "provider", "PATCH", { providerId }, "Assigned");
            }}
            value={request.providerId ?? ""}
          >
            <option disabled value="">Pick one</option>
            {providers.map((row) => (
              <option key={row.id} value={row.id}>
                {row.fullName} · {providerRoleLabel(row.category)} · {row.area}
              </option>
            ))}
          </Select>
        ) : (
          <p className="text-[13px] text-muted-foreground">No approved providers yet.</p>
        )}
      </Block>

      <Block title="Update">
        <form className="space-y-3" onSubmit={saveStatus}>
          <div className="flex flex-wrap gap-1.5">
            {STATUSES.map((option) => (
              <button
                aria-pressed={status === option}
                className={`rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  status === option ? "border-role-admin bg-role-admin-soft text-role-admin" : "border-border text-muted-foreground hover:text-foreground"
                }`}
                key={option}
                onClick={() => setStatus(option)}
                type="button"
              >
                {words(option)}
              </button>
            ))}
          </div>
          {status === "SCHEDULED" ? (
            <Input label="Coming on" min={hostelToday().toISOString().slice(0, 10)} name="scheduledOn" onChange={(event) => setScheduledOn(event.target.value)} type="date" value={scheduledOn} />
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Note" name="note" onChange={(event) => setNote(event.target.value)} placeholder="Part on order" value={note} />
            <Input label="Cost" name="cost" onChange={(event) => setCost(event.target.value)} placeholder="Rs 1,200 with the part" value={cost} />
          </div>
          <div className="flex justify-end">
            <Button disabled={busy !== "" || (status === "SCHEDULED" && !scheduledOn)} size="sm" type="submit">
              {busy === "status" ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </Block>

      <Block title="Notes">
        {(request.comments ?? []).map((entry) => (
          <div className="rounded-xl bg-muted/50 px-3 py-2.5" key={entry.id}>
            <p className="text-sm text-foreground">{entry.message}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              {entry.visibility === "PROVIDER_NOTE" ? "For the provider" : "Staff only"}
              {entry.createdAt ? ` · ${formatHostelDateTime(entry.createdAt)}` : ""}
            </p>
          </div>
        ))}
        <form className="space-y-3" onSubmit={addNote}>
          <TextArea label="Add a note" name="comment" onChange={(event) => setComment(event.target.value)} value={comment} />
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-[13px] font-medium text-foreground">
              <input checked={forProvider} className="size-4 accent-role-admin" onChange={(event) => setForProvider(event.target.checked)} type="checkbox" />
              Show it to the provider
            </label>
            <Button disabled={busy !== "" || !comment.trim()} size="sm" type="submit" variant="outline">
              {busy === "comment" ? "Adding…" : "Add note"}
            </Button>
          </div>
        </form>
      </Block>
    </div>
  );
}
