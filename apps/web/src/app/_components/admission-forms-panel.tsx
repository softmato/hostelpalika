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
type FormLink = {
  address: string;
  enabled: boolean;
  hostelName: string;
  /** The same logo as a data: URL, for Download (no cross-site fetch). */
  logoDataUrl?: string | null;
  /** Only when the hostel has its own logo (Custom Branding); never a stand-in. */
  logoUrl: string | null;
  phone: string;
  qrDataUrl: string | null;
  url: string;
};

const WORDMARK = "/brand/hostelpalika-wordmark.webp";
const CARD_GREEN = "#0a8a4b";

/** The printed card: logo + name, the QR in green corners, branch details, Powered by. Always light, it goes on paper. */
function FormQrCard({ data }: { data: FormLink }) {
  return (
    <div className="flex w-full max-w-[22rem] flex-col items-center rounded-2xl bg-white px-6 pb-5 pt-6 text-center text-neutral-950">
      <div className="flex items-center gap-2.5">
        {data.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the hostel's public logo
          <img alt="" className="size-10 rounded-lg object-contain" src={data.logoUrl} />
        ) : null}
        <p className="text-xl font-bold tracking-tight">{data.hostelName}</p>
      </div>
      <p className="mt-4 text-xs font-semibold uppercase tracking-[0.12em]" style={{ color: CARD_GREEN }}>
        Scan to join
      </p>
      <div className="relative mt-2 p-3.5">
        {["left-0 top-0 rounded-tl-lg border-b-0 border-r-0", "right-0 top-0 rounded-tr-lg border-b-0 border-l-0", "bottom-0 left-0 rounded-bl-lg border-r-0 border-t-0", "bottom-0 right-0 rounded-br-lg border-l-0 border-t-0"].map((corner) => (
          <span className={`absolute size-6 border-[3px] ${corner}`} key={corner} style={{ borderColor: CARD_GREEN }} />
        ))}
        {data.qrDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a data: URL
          <img alt="Form QR" className="size-52" src={data.qrDataUrl} />
        ) : null}
      </div>
      {data.address ? <p className="mt-3 text-sm text-neutral-600">{data.address}</p> : null}
      {data.phone ? <p className="mt-1 text-sm">{data.phone}</p> : null}
      <div className="mb-3 mt-4 h-px w-full bg-neutral-200" />
      <p className="text-[11px] text-neutral-500">Powered by</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
      <img alt="HostelPalika" className="mt-1 h-5" src={WORDMARK} />
    </div>
  );
}

function loadImage(src: string, cors: boolean) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    if (cors) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/** The same card drawn on a canvas at print size, for Download. */
async function cardPng(data: FormLink): Promise<Blob | null> {
  const [qr, wordmark, logo] = await Promise.all([
    data.qrDataUrl ? loadImage(data.qrDataUrl, false) : null,
    loadImage(WORDMARK, false),
    data.logoDataUrl ? loadImage(data.logoDataUrl, false) : data.logoUrl ? loadImage(data.logoUrl, true) : null,
  ]);
  const W = 1080;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx || !qr) return null;
  const font = (weight: number, size: number) => `${weight} ${size}px Inter, "Segoe UI", system-ui, sans-serif`;
  const rows: Array<[string, number, number, string]> = [];
  if (data.address) rows.push([data.address, 400, 34, "#555"]);
  if (data.phone) rows.push([data.phone, 400, 34, "#111"]);
  const H = 1250 + rows.length * 52;
  canvas.width = W;
  canvas.height = H;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  ctx.font = font(700, 58);
  const nameWidth = ctx.measureText(data.hostelName).width;
  const logoSize = logo ? 96 : 0;
  const gap = logo ? 28 : 0;
  const startX = (W - (logoSize + gap + nameWidth)) / 2;
  if (logo) ctx.drawImage(logo, startX, 70, logoSize, logoSize);
  ctx.fillStyle = "#0b0b0b";
  ctx.textAlign = "left";
  ctx.fillText(data.hostelName, startX + logoSize + gap, 138, W - 120);
  ctx.textAlign = "center";

  ctx.fillStyle = CARD_GREEN;
  ctx.font = font(600, 30);
  ctx.fillText("SCAN TO JOIN", W / 2, 240);

  const q = 600;
  const qx = (W - q) / 2;
  const qy = 290;
  ctx.drawImage(qr, qx, qy, q, q);
  const pad = 40;
  const arm = 70;
  ctx.strokeStyle = CARD_GREEN;
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  for (const [cx, cy, dx, dy] of [
    [qx - pad, qy - pad, 1, 1],
    [qx + q + pad, qy - pad, -1, 1],
    [qx - pad, qy + q + pad, 1, -1],
    [qx + q + pad, qy + q + pad, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * arm);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * arm, cy);
    ctx.stroke();
  }

  let y = qy + q + pad + 80;
  for (const [text, weight, size, color] of rows) {
    ctx.font = font(weight, size);
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2, y, W - 120);
    y += 52;
  }
  y += 10;
  ctx.fillStyle = "#e5e5e5";
  ctx.fillRect(90, y, W - 180, 2);
  ctx.fillStyle = "#777";
  ctx.font = font(400, 28);
  ctx.fillText("Powered by", W / 2, y + 62);
  if (wordmark) {
    const wh = 60;
    const ww = (wordmark.width / wordmark.height) * wh;
    ctx.drawImage(wordmark, (W - ww) / 2, y + 86, ww, wh);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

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
            {data ? `${data.hostelName}. ` : ""}New people and those already living here scan this QR. Their form lands in this hostel&apos;s Just submitted.
          </DialogDescription>
        </DialogHeader>
        {!data ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{link.message || "Loading…"}</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-3 rounded-xl bg-muted/40 p-3">
              <FormQrCard data={data} />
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
                {copied ? "Copied" : "Copy link"}
              </Button>
              <Button
                disabled={!data.qrDataUrl}
                onClick={async () => {
                  const blob = await cardPng(data);
                  if (!blob) return;
                  const href = URL.createObjectURL(blob);
                  const anchor = Object.assign(document.createElement("a"), {
                    download: `${data.hostelName || "hostel"} QR.png`,
                    href,
                  });
                  anchor.click();
                  window.setTimeout(() => URL.revokeObjectURL(href), 2000);
                }}
              >
                <Download className="size-4" />
                Download QR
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
