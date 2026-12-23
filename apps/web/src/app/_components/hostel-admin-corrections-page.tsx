"use client";

import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";
import { billTitle } from "@hostel/shared/constants/bill-title";
import { type FormEvent, memo, useState } from "react";

import {
  DetailField,
  EmptyInline,
  InitialsAvatar,
  PortalPageHeader,
  RoleButton,
  SectionCard,
  TabBar,
} from "@/app/_components/portal-dashboard-ui";
import { currency, EmptyState, Input, LoadingRows } from "@/app/_components/shared-ui";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { monthLabel } from "@/lib/format-month";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { toast } from "@/stores/toast-store";

/** One voided bill, or one waived fine. */
type Correction = {
  /** The bill's total for a void; what came off for a waive. */
  amount: number | null;
  at: string | null;
  by: string | null;
  id: string;
  lines: { amount: number; basis: string; description: string }[];
  period: string | null;
  reason: string | null;
  resident: { id: string; name: string; roomNumber: string | null };
  totalAmount: number;
};

type Kind = "voided" | "waived";

/** Every bill the hostel cancelled and every late fine it took off, with the undo. */
export const HostelAdminCorrectionsPageContent = memo(function HostelAdminCorrectionsPageContent() {
  const invalidate = useInvalidateResources();
  const list = usePortalResource<Record<Kind, Correction[]>>(hostelAdminEndpoints.corrections, {
    errorMessage: "This list could not be loaded.",
  });
  const [kind, setKind] = useState<Kind>("voided");
  const [open, setOpen] = useState<Correction | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = list.data?.[kind] ?? [];
  const voided = kind === "voided";
  const titleOf = (row: Correction) => billTitle(row, monthLabel);

  const undo = async (event: FormEvent) => {
    event.preventDefault();
    if (!open || !password || busy) return;
    setBusy(true);
    setError("");
    try {
      await browserApi(
        `/api/v1/hostel-admin/finance/invoices/${open.id}/${voided ? "restore" : "restore-fine"}`,
        { body: JSON.stringify({ password }), method: "POST" },
      );
      toast.success({
        description: `${open.resident.name} · ${titleOf(open)}`,
        title: voided ? "Bill restored" : "Fine back on the bill",
      });
      setOpen(null);
      invalidate(hostelAdminEndpoints.corrections);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not undo this.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1448px] space-y-5">
      <PortalPageHeader description="Bills you cancelled and fines you took off." title="Voided & waived" />
      <SectionCard>
        <TabBar
          className="mb-3"
          onChange={(key) => setKind(key as Kind)}
          tabs={[
            { key: "voided", label: `Voided bills · ${list.data?.voided.length ?? 0}` },
            { key: "waived", label: `Waived fines · ${list.data?.waived.length ?? 0}` },
          ]}
          tone="admin"
          value={kind}
        />
        {list.state === "loading" ? <LoadingRows /> : null}
        {list.state === "error" ? <EmptyState label={list.message || "This list could not be loaded."} /> : null}
        {list.state === "ready" && rows.length === 0 ? (
          <EmptyInline glyph="receipt" label={voided ? "No voided bills." : "No waived fines."} />
        ) : null}
        <ul className="divide-y divide-border/60">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-role-admin"
                onClick={() => {
                  setOpen(row);
                  setPassword("");
                  setError("");
                }}
                type="button"
              >
                <InitialsAvatar name={row.resident.name} tone="admin" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground">{row.resident.name}</span>
                  <span className="block truncate text-[12.5px] text-muted-foreground">
                    {[titleOf(row), voided ? row.reason : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-semibold tabular-nums text-foreground">
                    {row.amount === null ? "—" : currency(row.amount)}
                  </span>
                  <span className="block text-[12px] text-muted-foreground">{formatHostelDate(row.at)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </SectionCard>

      <Dialog onOpenChange={(next) => (next ? null : setOpen(null))} open={open !== null}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{open?.resident.name}</DialogTitle>
            <DialogDescription>{open ? titleOf(open) : ""}</DialogDescription>
          </DialogHeader>
          {open ? (
            <form className="space-y-4" onSubmit={undo}>
              <div className="grid grid-cols-2 gap-3">
                <DetailField label={voided ? "Bill" : "Fine taken off"} value={open.amount === null ? "Not recorded" : currency(open.amount)} />
                {voided ? null : <DetailField label="Bill now" value={currency(open.totalAmount)} />}
                <DetailField label="When" value={formatHostelDateTime(open.at)} />
                <DetailField label="By" value={open.by ?? "—"} />
                {open.resident.roomNumber ? <DetailField label="Room" value={open.resident.roomNumber} /> : null}
                {voided && open.reason ? <DetailField label="Reason" value={open.reason} /> : null}
              </div>
              <Input
                autoComplete="current-password"
                hint={voided ? "The bill is owed again and the resident is told." : "The fine comes back, keeps growing, and the resident is told."}
                label="Owner's password"
                name="password"
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                value={password}
              />
              {error ? <p className="text-[13px] text-destructive" role="alert">{error}</p> : null}
              <div className="flex justify-end">
                <RoleButton disabled={!password || busy} tone="admin" type="submit">
                  {busy ? "Working…" : voided ? "Restore this bill" : "Put the fine back"}
                </RoleButton>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
});
