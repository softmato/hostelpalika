"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { toast } from "@/stores/toast-store";
import { Input } from "./shared-ui";

/** One person's own monthly fee, with the reason kept. "Use the rate card" clears it. Zero is a free stay. */
export function ResidentFeeDialog({
  current,
  hasOwnFee,
  onSaved,
  residentId,
}: {
  current: number | null;
  hasOwnFee: boolean;
  onSaved: () => void;
  residentId: string;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(monthlyFee: number | null) {
    setBusy(true);
    setError("");
    try {
      await browserApi(hostelAdminEndpoints.residentFees, {
        body: JSON.stringify({ monthlyFee, reason: reason.trim() || undefined, residentIds: [residentId] }),
        method: "PATCH",
      });
      toast.success(monthlyFee === null ? "Back on the rate card" : "Monthly fee saved");
      setOpen(false);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    const value = Number(amount.replace(/,/g, ""));

    if (!amount.trim() || !Number.isInteger(value) || value < 0) return setError("Write the fee in whole rupees.");
    if (reason.trim().length < 3) return setError("Say why it is different.");
    void save(value);
  }

  return (
    <>
      <button
        className="ml-2 text-[12.5px] font-semibold text-role-admin underline-offset-4 hover:underline"
        onClick={() => {
          setAmount(current === null ? "" : String(current));
          setReason("");
          setError("");
          setOpen(true);
        }}
        type="button"
      >
        Change
      </button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Monthly fee</DialogTitle>
            <DialogDescription>For this resident only. 0 means a free stay.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Input label="Fee (NPR)" name="monthlyFee" onChange={(event) => setAmount(event.target.value)} required value={amount} />
            <Input
              label="Why"
              name="reason"
              onChange={(event) => setReason(event.target.value)}
              placeholder="Staff discount, agreed with the owner"
              required
              value={reason}
            />
            {error ? (
              <p className="text-[13px] text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            {hasOwnFee ? (
              <Button disabled={busy} onClick={() => void save(null)} type="button" variant="outline">
                Use the rate card
              </Button>
            ) : null}
            <Button disabled={busy} onClick={submit} type="button">
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
