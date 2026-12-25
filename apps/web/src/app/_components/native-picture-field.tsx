"use client";

import { NATIVE_FINAL_LOOK, type NativePicture } from "@hostel/shared/plans/native-brand";
import { useState } from "react";

import { AlertTriangle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { uploadFile } from "@/lib/uploads/uploader";

/** Said wherever a client chooses its look. */
export function FinalLook() {
  return (
    <p className="flex gap-2 rounded-xl bg-warning/10 p-3.5 text-[13.5px] leading-5" role="note">
      <AlertTriangle className="mt-px size-4 shrink-0 text-warning" />
      {NATIVE_FINAL_LOOK}
    </p>
  );
}

/** 1024 across at most, and under what the server takes. Null when it does not open. */
async function smaller(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [width, height] = [image.naturalWidth || 512, image.naturalHeight || 512];
    for (const side of [1024, 512, 256]) {
      const scale = Math.min(1, side / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.92)); // PNG where a browser cannot write WebP
      if (blob && blob.size <= 1 << 20) return new File([blob], `picture.${blob.type.split("/")[1]}`, { type: blob.type });
    }
  } catch {
    // Not a picture this browser knows.
  } finally {
    URL.revokeObjectURL(url);
  }
  return null;
}

/** `token` is for taking it back, while its package is not sent. */
export type KeptPicture = NativePicture & { token?: string };

/** Deletes a picture its package no longer has. One that does not go now is swept later. */
export function dropPicture(picture: KeptPicture | undefined) {
  if (picture?.token) void browserApi(`/api/v1/public/native-pictures/${picture.id}`, { body: JSON.stringify({ claimToken: picture.token }), keepalive: true, method: "DELETE" }).catch(() => {});
}

/**
 * One picture of a client's look, its logo or its app icon. It is kept for a package that is
 * being built; `live` is a client's own, which stays.
 */
export function PictureField({ label, live, onPick, url }: { label: string; live?: boolean; onPick: (picture: KeptPicture | null) => void; url: string | null }) {
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const small = live ? file : await smaller(file);
    setWrong(!small);
    const kept = small && (await uploadFile(small, live ? { accessLevel: "PUBLIC", kind: "image", label, optimizeImage: true } : { kind: "image", label, silent: true, target: "native-picture" }));
    if (kept?.assetId && kept.url) onPick({ id: kept.assetId, token: kept.claimToken, url: kept.url });
    setBusy(false);
  }

  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40">
          {url ? <img alt={label} className="size-full object-contain" src={url} /> : null}
        </div>
        <label className="cursor-pointer whitespace-nowrap rounded-lg border border-border px-3 py-2 text-[13px] font-semibold transition-colors hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          {busy ? "Adding…" : `${url ? "Change" : "Add"} ${label.toLowerCase()}`}
          <input
            accept="image/*"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              void pick(event.target.files?.[0]);
              event.target.value = ""; // the same picture can be picked again
            }}
            type="file"
          />
        </label>
        {url ? (
          <Button aria-label={`Remove ${label.toLowerCase()}`} onClick={() => onPick(null)} size="sm" type="button" variant="ghost">
            Remove
          </Button>
        ) : null}
      </div>
      {wrong ? <p className="mt-1.5 text-[13px] text-destructive" role="alert">This picture does not open. Try a PNG or a JPG.</p> : null}
    </div>
  );
}
