"use client";

import { Camera, FileText, ImagePlus, UserRound } from "@/components/icons";
import { useRef, useState } from "react";

import { PhotoCropper } from "@/components/photo-cropper";
import { Button } from "@/components/ui/button";
import { WebCameraModal } from "@/components/web-camera-modal";
import { uploadRegistrationDocument } from "@/lib/uploads/registration-document";

/**
 * The admission form's photo and citizenship / ID scans: the person's own Form
 * QR (`admission-form-page`) and the warden's form on the Residents page. Both
 * go through the anonymous private upload; the server claims them for the
 * hostel (`claimApplicantPhoto`, `claimAdmissionDocuments`).
 */

export type DocumentKind = "APPLICANT_ID" | "GUARDIAN_ID";

/** No `fileAssetId` yet means it is still uploading. */
export type Upload = { claimToken?: string; fileAssetId?: string; name: string; preview: string | null };

const DOCUMENT_ORDER: DocumentKind[] = ["APPLICANT_ID", "GUARDIAN_ID"];

/**
 * A phone camera's photo cut to 1600px, so it stays under the anonymous
 * upload's 5 MB cap. Small files and anything that will not decode go as they are.
 */
export async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= 1_500_000) return file;

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");

    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));

    return blob ? new File([blob], `${file.name.replace(/\.\w+$/, "")}.jpg`, { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

export function useApplicantUploads(onError: (message: string) => void) {
  const [photo, setPhoto] = useState<Upload | null>(null);
  const [scans, setScans] = useState<Partial<Record<DocumentKind, Upload>>>({});

  /** Up the moment it is chosen, privately — the hostel reads it through its own staff route. */
  async function attachPhoto(file: File) {
    setPhoto({ name: file.name, preview: URL.createObjectURL(file) });

    try {
      const uploaded = await uploadRegistrationDocument(file, "Photo");

      setPhoto((current) => (current ? { ...current, ...uploaded } : current));
    } catch {
      setPhoto(null);
      onError("That photo could not be uploaded. Try another one.");
    }
  }

  async function attachScan(kind: DocumentKind, picked: File) {
    const file = await shrinkImage(picked);

    setScans((current) => ({
      ...current,
      [kind]: { name: file.name, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null },
    }));

    try {
      const uploaded = await uploadRegistrationDocument(file, "Document");

      setScans((current) => (current[kind] ? { ...current, [kind]: { ...current[kind], ...uploaded } } : current));
    } catch {
      setScans((current) => ({ ...current, [kind]: undefined }));
      onError("That document could not be uploaded. Try another photo of it.");
    }
  }

  /** The first thing still missing, in the words of whoever is filling it (`you`: the person themself). */
  function problem(guardianRequired: boolean, you: boolean): string | null {
    if (!photo) return you ? "Add your photo — take one or upload one." : "Add their photo — it goes on their ID card.";
    if (!photo.fileAssetId || !photo.claimToken) return "The photo is still uploading.";
    if (Object.values(scans).some((scan) => scan && !scan.fileAssetId)) return "A document is still uploading.";
    if (!scans.APPLICANT_ID) {
      return `Add a photo of ${you ? "your" : "their"} ID (Citizenship, NID, Birth Certificate, or ID Card).`;
    }
    if (guardianRequired && !scans.GUARDIAN_ID) {
      return `This hostel needs ${you ? "your" : "their"} guardian's ID (Citizenship, NID, Birth Certificate, or ID Card) too.`;
    }

    return null;
  }

  /** What the server's `photo` and `documents` read; call after `problem` is null. */
  function payload() {
    return {
      documents: DOCUMENT_ORDER.flatMap((kind) => {
        const scan = scans[kind];

        return scan?.fileAssetId && scan.claimToken
          ? [{ claimToken: scan.claimToken, fileAssetId: scan.fileAssetId, kind }]
          : [];
      }),
      photo:
        photo?.fileAssetId && photo.claimToken
          ? { claimToken: photo.claimToken, fileAssetId: photo.fileAssetId }
          : undefined,
    };
  }

  return { attachPhoto, attachScan, payload, photo, problem, scans };
}

type Uploads = ReturnType<typeof useApplicantUploads>;

export function ApplicantPhotoField({
  hint,
  title,
  uploads,
}: {
  hint: string;
  title: string;
  uploads: Uploads;
}) {
  const [camera, setCamera] = useState(false);
  const [cropping, setCropping] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { attachPhoto, photo } = uploads;
  const uploading = Boolean(photo && !photo.fileAssetId);

  return (
    <>
      {camera ? (
        <WebCameraModal
          aspectRatio={1}
          facingMode="user"
          onCapture={(file) => {
            setCamera(false);
            void attachPhoto(file);
          }}
          onClose={() => setCamera(false)}
          title={title}
        />
      ) : null}
      {cropping ? (
        <PhotoCropper
          file={cropping}
          onCancel={() => setCropping(null)}
          onCropped={(file) => {
            setCropping(null);
            void attachPhoto(file);
          }}
        />
      ) : null}
      <div className="flex items-center gap-4">
        <div
          className={`flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-brand-teal bg-muted ${
            uploading ? "opacity-50" : ""
          }`}
        >
          {photo?.preview ? (
            // A local preview of the picked file, never a remote URL.
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="Photo" className="size-full object-cover" src={photo.preview} />
          ) : (
            <UserRound className="size-10 text-muted-foreground" />
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2">
          <Button className="h-10" disabled={uploading} onClick={() => setCamera(true)} type="button">
            <Camera className="size-4" />
            {photo ? "Take again" : "Take photo"}
          </Button>
          <Button
            className="h-10"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
            type="button"
            variant="outline"
          >
            <ImagePlus className="size-4" />
            Upload photo
          </Button>
          <input
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];

              event.target.value = "";
              if (file) setCropping(file);
            }}
            ref={fileInput}
            type="file"
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{uploading ? "Uploading the photo…" : hint}</p>
    </>
  );
}

export function ApplicantDocumentFields({
  guardianRequired,
  labels,
  uploads,
}: {
  guardianRequired: boolean;
  labels: Record<DocumentKind, string>;
  uploads: Uploads;
}) {
  const button =
    "inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-muted";

  return DOCUMENT_ORDER.map((kind) => {
    const label = labels[kind];
    const scan = uploads.scans[kind];
    const required = kind === "APPLICANT_ID" || guardianRequired;
    const waiting = Boolean(scan && !scan.fileAssetId);
    const pick = (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];

      event.target.value = "";
      if (file) void uploads.attachScan(kind, file);
    };

    return (
      <div className="space-y-3 border-t border-border pt-4 first-of-type:border-t-0 first-of-type:pt-0" key={kind}>
        <div className="flex items-center gap-3">
          <div
            className={`flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted ${
              waiting ? "opacity-50" : ""
            }`}
          >
            {scan?.preview ? (
              // A local preview of the picked file, never a remote URL.
              // eslint-disable-next-line @next/next/no-img-element
              <img alt={label} className="size-full object-cover" src={scan.preview} />
            ) : (
              <FileText className="size-6 text-muted-foreground" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{label}</p>
            <p className="truncate text-xs text-muted-foreground">
              {waiting ? "Uploading…" : scan ? scan.name : required ? "Required" : "Optional"}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <label className={button}>
            <Camera className="size-4" />
            {scan ? "Take again" : "Take photo"}
            <input accept="image/*" capture="environment" className="hidden" disabled={waiting} onChange={pick} type="file" />
          </label>
          <label className={button}>
            <ImagePlus className="size-4" />
            Upload
            <input
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              disabled={waiting}
              onChange={pick}
              type="file"
            />
          </label>
        </div>
      </div>
    );
  });
}
