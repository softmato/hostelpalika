"use client";

import { Check, Copy, Download } from "@/components/icons";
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
import { WhatsAppMark } from "@/components/whatsapp-mark";
import { usePortalResource } from "@/lib/portal-query";
import type { ResidentDetails } from "@/lib/residents/resident-details.validation";

/**
 * The hostel's one QR on the web (`modules/residents/admission-form.service.ts`).
 * What people send through it is listed by `submitted-panel.tsx`.
 */

export type AdmissionForm = {
  details: ResidentDetails | null;
  email: string;
  firstName: string;
  id: string;
  lastName: string;
  /** They ticked "I already live in this hostel". Staff still decide on Check. */
  livesHere?: boolean;
  phone: string;
  photo: string | null;
  /** "My room no." they wrote; a hint for staff, never a room. */
  roomNote?: string;
  residentType: "OTHER" | "STUDENT" | "WORKING_PROFESSIONAL";
  submittedAt: string;
};

export const ADMISSION_FORMS_URL = "/api/v1/hostel-admin/residents/admission-forms";
const LINK_URL = "/api/v1/hostel-admin/residents/admission-form-link";
type FormLink = { enabled: boolean; hostelName: string; qrDataUrl: string | null; url: string };

/** The hostel's Form QR, to print at the desk or send to someone before they come. */
export function FormQrDialog({ onClose }: { onClose: () => void }) {
  const link = usePortalResource<FormLink>(LINK_URL, { errorMessage: "Could not load the Form QR." });
  const [copied, setCopied] = useState(false);
  const data = link.data;
  const message = data ? `Fill ${data.hostelName}'s admission form here:\n${data.url}` : "";

  return (
    <Dialog onOpenChange={(next) => (next ? null : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Your QR</DialogTitle>
          <DialogDescription>
            New people and those already living here scan the same QR. Their form lands in Just submitted for you to check.
          </DialogDescription>
        </DialogHeader>
        {!data ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{link.message || "Loading…"}</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-muted/30 p-4">
              {data.qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- a data: URL
                <img alt="Form QR" className="size-52 rounded-lg bg-white p-2" src={data.qrDataUrl} />
              ) : null}
              <p className="break-all text-center font-mono text-xs text-muted-foreground">{data.url}</p>
            </div>
            <Button asChild className="h-11 w-full" variant="outline">
              <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} rel="noreferrer" target="_blank">
                <WhatsAppMark className="size-5" />
                Send on WhatsApp
              </a>
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                onClick={async () => {
                  await navigator.clipboard.writeText(data.url).catch(() => null);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1800);
                }}
                variant="outline"
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button asChild disabled={!data.qrDataUrl} variant="outline">
                <a download="form-qr.png" href={data.qrDataUrl ?? undefined}>
                  <Download className="size-4" />
                  QR
                </a>
              </Button>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose} variant="outline">
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
