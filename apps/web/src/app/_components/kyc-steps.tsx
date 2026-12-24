"use client";

import { apiUrl } from "@/lib/api-url";
import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { Check, Copy, FileText, Loader2, Plus, QrCode, Trash2, User, Users, Zap } from "@/components/icons";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { useGuideLang, useKycText } from "@/app/_components/guide/guide-lang";
import { FloorsPanel } from "@/app/_components/hostel-admin-floors-panel";
import { HostelPayoutAccountPanel } from "@/app/_components/hostel-payout-account-panel";
import { facilityOptions } from "@/app/_components/registration-fields";
import { RoomTypesPanel } from "@/app/_components/room-types-panel";
import { FoodWeekEditor, type FoodRoutineView } from "@/components/food/food-week-editor";
import { LocationPicker, type LocationPickerValue } from "@/components/maps/location-picker";
import { Button } from "@/components/ui/button";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { API_WRITE_EVENT, browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import type { HostelPhoto } from "@/lib/hostel-photos";
import { usePortalResource } from "@/lib/portal-query";
import { useSiblingHostels } from "@/lib/use-sibling-hostels";
import { uploadRegistrationDocument } from "@/lib/uploads/registration-document";
import { uploadFiles } from "@/lib/uploads/uploader";
import { cn } from "@/lib/utils";
import { SignaturePad } from "@/components/signature-pad";
import { downloadFile } from "@/lib/downloads/downloader";
import { isSignatureComplete } from "@/lib/signature";
import { addressFromPin, savedAddress } from "@hostel/shared/constants/kyc-address";
import { PAYMENT_WAYS } from "@hostel/shared/constants/payment-ways";
import { AGREEMENT_INTRO_NE, agreementInNepali, photosNeeded } from "@hostel/shared/constants/kyc-ne";

/**
 * Every Hostel KYC step, filled in place and showing what is already saved —
 * photos as photos, documents as previews, the menu as a menu. Nothing here
 * sends the owner to another page; the heavy editors (room types, floors, the
 * week's menu, the map) are the same components their own screens use.
 */

export const KYC_ENDPOINT = "/api/v1/hostel-admin/kyc";

export type Kyc = {
  /** What the details step pre-fills from. */
  details?: { address: string; area: string; city: string; hostelType: string | null };
  documents: {
    canRemove?: boolean;
    fileAssetId?: string | null;
    fileName: string | null;
    id: string;
    mimeType?: string | null;
    rejectionReason?: string | null;
    status: string;
    type: string;
  }[];
  facilities: string[];
  minPhotos: number;
  percent: number;
  photoCount: number;
  /** A quick sign-up's review (docs/QUICK_SIGNUP_KYC_TRIAL.md); null for every older hostel. */
  review?: {
    canSubmit: boolean;
    missing: string[];
    note: string | null;
    status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
    submittedAt: string | null;
  } | null;
  rules: string[];
  steps: { done: boolean; key: string; required?: boolean }[];
};

/**
 * Until our team approves it, only the required steps are on screen; the rest
 * opens after. The server sends them in walking order.
 */
export function kycProgress(kyc: Kyc) {
  const pending = Boolean(kyc.review) && kyc.review?.status !== "APPROVED";
  const steps = pending ? kyc.steps.filter((step) => step.required) : kyc.steps;
  const done = steps.filter((step) => step.done).length;

  return { done, left: steps.length - done, pending, percent: steps.length ? Math.round((done / steps.length) * 100) : 0, steps };
}

/** Steps whose editor needs the card's full width. */
export const WIDE_STEPS = new Set(["documents", "food", "location", "photos", "rates", "rooms"]);

const PRIMARY =
  "inline-flex h-11 w-full items-center justify-center rounded-xl bg-brand-teal px-5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50";
const INPUT =
  "h-11 w-full rounded-xl border border-border bg-background px-3 text-sm font-normal text-foreground outline-none transition focus:border-brand-teal";
const LABEL = "grid gap-1.5 text-sm font-semibold text-foreground";

const HOSTEL_TYPES = [
  { icon: User, label: "Boys", value: "BOYS" },
  { icon: User, label: "Girls", value: "GIRLS" },
  { icon: Users, label: "Co-living", value: "CO_LIVING" },
] as const;

const DOCUMENTS = [
  { hint: "Citizenship, passport or licence", label: "Your ID", match: (type: string) => !/pan|vat/i.test(type), type: "Owner ID proof" },
  { hint: "", label: "PAN / VAT", match: (type: string) => /pan|vat/i.test(type), type: "PAN / VAT document" },
] as const;

function errorText(caught: unknown) {
  return caught instanceof Error ? caught.message : "That did not save.";
}

const fileUrl = (assetId: string) => `/api/v1/files/${assetId}/url`;

export function KycStepBody({
  kyc,
  onChange,
  onSaved,
  stepKey,
}: {
  kyc: Kyc;
  /** Re-read the KYC without moving on. */
  onChange: () => void;
  /** Re-read and go to the next open step. */
  onSaved: () => Promise<void>;
  stepKey: string;
}) {
  switch (stepKey) {
    case "details":
      return <DetailsStep initial={kyc.details} onSaved={onSaved} />;
    case "photos":
      return <PhotosStep kyc={kyc} onChange={onChange} />;
    case "rates":
      return (
        <div className="space-y-6">
          <RoomTypesPanel />
          <RentStep onChange={onChange} onSaved={onSaved} />
        </div>
      );
    case "rooms":
      return <FloorsPanel />;
    case "documents":
      return <DocumentsStep kyc={kyc} onChange={onChange} />;
    case "payout":
      return <HostelPayoutAccountPanel />;
    case "payments":
      return <PaymentsStep onSaved={onSaved} />;
    case "opening":
      return <OpeningStep onSaved={onSaved} />;
    case "food":
      return <FoodStep onChange={onChange} />;
    case "rules":
      return <RulesStep initial={kyc.rules} onSaved={onSaved} />;
    case "facilities":
      return <FacilitiesStep initial={kyc.facilities} onSaved={onSaved} />;
    case "location":
      return <LocationStep onSaved={onSaved} />;
    case "agreement":
      return <AgreementStep onSaved={onSaved} />;
    default:
      return null;
  }
}

/** Save button + inline error, shared by the small forms below. */
export function SaveForm({
  children,
  disabled,
  label = "Save",
  onSave,
}: {
  children: ReactNode;
  disabled?: boolean;
  label?: string;
  onSave: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setError("");
        try {
          await onSave();
        } catch (caught) {
          setError(errorText(caught));
        } finally {
          setSaving(false);
        }
      }}
    >
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <button className={PRIMARY} disabled={disabled || saving} type="submit">
        {saving ? "Saving…" : label}
      </button>
    </form>
  );
}

/* Hostel details ---------------------------------------------------------- */

/** Who lives here: one tap saves it and moves on. The address is the map step's. */
function DetailsStep({ initial, onSaved }: { initial: Kyc["details"]; onSaved: () => Promise<void> }) {
  const t = useKycText();
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const chosen = saving || (initial?.hostelType ?? "");

  async function choose(hostelType: string) {
    setSaving(hostelType);
    setError("");
    try {
      if (hostelType !== initial?.hostelType) {
        await browserApi(hostelAdminEndpoints.profile, { body: JSON.stringify({ hostelType }), method: "PATCH" });
      }
      await onSaved();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving("");
    }
  }

  return (
    <div aria-label={t("Who lives here")} className="grid gap-3" role="radiogroup">
      {HOSTEL_TYPES.map((type) => {
        const on = chosen === type.value;

        return (
          <button
            aria-checked={on}
            className={cn(
              "flex min-h-16 items-center gap-4 rounded-2xl border px-5 text-left text-base font-semibold text-foreground transition disabled:opacity-60",
              on ? "border-brand-teal bg-brand-teal/10" : "border-border hover:bg-muted",
            )}
            disabled={Boolean(saving)}
            key={type.value}
            onClick={() => void choose(type.value)}
            role="radio"
            type="button"
          >
            <type.icon className={cn("size-6", on ? "text-brand-teal" : "text-muted-foreground")} />
            <span className="flex-1">{t(type.label)}</span>
            {on ? <Check className="size-5 text-brand-teal" strokeWidth={3} /> : null}
          </button>
        );
      })}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/* Photos ------------------------------------------------------------------ */

function PhotosStep({ kyc, onChange }: { kyc: Kyc; onChange: () => void }) {
  const profile = usePortalResource<{ hostel: { photos?: HostelPhoto[] } }>(hostelAdminEndpoints.profile);
  const photos = (profile.data?.hostel.photos ?? []).filter((photo) => photo.url && photo.kind !== "ROOM");
  const input = useRef<HTMLInputElement>(null);
  const kind = useRef<"EXTERIOR" | "INTERIOR">("EXTERIOR");
  const [busy, setBusy] = useState<"" | "EXTERIOR" | "INTERIOR">("");
  const [removing, setRemoving] = useState("");
  const { confirm, confirmDialog } = useConfirm();

  async function add(files: File[]) {
    setBusy(kind.current);

    try {
      for (const file of files) {
        const [outcome] = await uploadFiles([file], { accessLevel: "PUBLIC", kind: "image", label: "Hostel photo", silent: true });
        const assetId = outcome?.ok ? outcome.result.assetId : undefined;

        if (!assetId) continue;

        await browserApi(`${hostelAdminEndpoints.profile}/photos`, {
          body: JSON.stringify({ fileAssetId: assetId, kind: kind.current, url: fileUrl(assetId) }),
          method: "POST",
        });
        await profile.refreshAsync();
      }
    } finally {
      setBusy("");
      onChange();
    }
  }

  async function remove(photo: HostelPhoto) {
    if (!photo.id || !(await confirm({ actionLabel: "Remove", description: "It leaves your public gallery.", title: "Remove this photo?", tone: "destructive" }))) {
      return;
    }

    setRemoving(photo.id);

    try {
      await browserApi(`${hostelAdminEndpoints.profile}/photos/${photo.id}`, { method: "DELETE" });
      await profile.refreshAsync();
      onChange();
    } finally {
      setRemoving("");
    }
  }

  const t = useKycText();

  return (
    <div className="space-y-5">
      {confirmDialog}
      <input
        accept="image/*"
        className="hidden"
        multiple
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) void add(files);
        }}
        ref={input}
        type="file"
      />
      <p aria-live="polite" className="text-center text-base font-semibold text-foreground">
        {t(kyc.photoCount >= kyc.minPhotos ? "Photos are enough" : photosNeeded(kyc.photoCount, kyc.minPhotos))}
      </p>
      {(
        [
          ["EXTERIOR", "Outside"],
          ["INTERIOR", "Inside"],
        ] as const
      ).map(([value, title]) => {
        const ofKind = photos.filter((photo) => photo.kind === value);

        return (
          <div className="space-y-2" key={value}>
            <p className="text-sm font-semibold text-foreground">{t(title)}</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {ofKind.map((photo) => (
                <div className="group relative" key={photo.id ?? photo.url}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt={photo.alt || title}
                    className={cn("aspect-[4/3] w-full rounded-xl object-cover", removing === photo.id && "opacity-40")}
                    src={photo.url}
                  />
                  <button
                    aria-label="Remove photo"
                    className="absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-full bg-black/60 text-white"
                    onClick={() => void remove(photo)}
                    type="button"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              <button
                className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border text-xs font-semibold text-muted-foreground transition hover:border-brand-teal hover:text-brand-teal disabled:opacity-60"
                disabled={Boolean(busy)}
                onClick={() => {
                  kind.current = value;
                  input.current?.click();
                }}
                type="button"
              >
                {busy === value ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-5" />}
                {busy === value ? "Uploading…" : t("Add photo")}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* Rent -------------------------------------------------------------------- */

type FeeField = "admissionFee" | "depositAmount" | "formFee";

type Schedules = {
  roomTypes: { monthlyRent: number; roomType: string }[];
  schedules: {
    admissionFee?: number;
    depositAmount?: number;
    formFee?: number;
    rates: { monthlyAmount: number; roomType?: string | null }[];
    standing?: "current" | "past" | "upcoming";
  }[];
};

/** The joining fees — one figure each for the whole hostel. */
const FEE_FIELDS: { field: FeeField; label: string }[] = [
  { field: "admissionFee", label: "Admission" },
  { field: "formFee", label: "Form fee" },
  { field: "depositAmount", label: "Deposit" },
];

/**
 * A monthly rent per room type, plus the joining fees once for the hostel —
 * typed here and saved to the rate card without leaving KYC. A card that has
 * billed nobody is corrected in place; once it has, a changed price starts
 * next month (the server decides, see `saveKycRates`).
 */
function RentStep({ onChange, onSaved }: { onChange: () => void; onSaved: () => Promise<void> }) {
  const t = useKycText();
  const resource = usePortalResource<Schedules>(hostelAdminEndpoints.feeSchedules);
  // The room-type cards above read their rent off the profile, which the save re-projects.
  const profile = usePortalResource(hostelAdminEndpoints.profile);
  const [rents, setRents] = useState<Record<string, string>>({});
  const [fees, setFees] = useState<Partial<Record<FeeField, string>>>({});
  const [note, setNote] = useState("");
  const { refresh } = resource;

  // A room type added in the panel above shows up here at once.
  useEffect(() => {
    window.addEventListener(API_WRITE_EVENT, refresh);
    return () => window.removeEventListener(API_WRITE_EVENT, refresh);
  }, [refresh]);

  const data = resource.data;

  if (!data) return <div className="h-24 animate-pulse rounded-2xl bg-muted" />;
  if (data.roomTypes.length === 0) return null;

  const card = data.schedules.find((item) => item.standing === "upcoming") ?? data.schedules.find((item) => item.standing === "current");
  const savedRent = (roomType: string) =>
    card?.rates.find((item) => (item.roomType ?? "").toLowerCase() === roomType.toLowerCase())?.monthlyAmount;
  const rentOf = (roomType: string) => rents[roomType] ?? String(savedRent(roomType) ?? "");
  const feeOf = (field: FeeField) => fees[field] ?? (card?.[field] ? String(card[field]) : "");
  const rates = data.roomTypes
    .filter((type) => Number(rentOf(type.roomType)) > 0)
    .map((type) => ({ monthlyAmount: Number(rentOf(type.roomType)), roomType: type.roomType }));
  const digits = (value: string) => value.replace(/\D/g, "");

  return (
    <section className="space-y-3">
      <h3 className="font-heading text-[15px] font-semibold text-foreground">{t("Rent / month")}</h3>
      <SaveForm
        disabled={rates.length === 0}
        label={t("Save")}
        onSave={async () => {
          const saved = await browserApi<{ nextMonth: boolean }>(`${hostelAdminEndpoints.feeSchedules}/kyc`, {
            body: JSON.stringify({
              admissionFee: Number(feeOf("admissionFee")) || 0,
              depositAmount: Number(feeOf("depositAmount")) || 0,
              formFee: Number(feeOf("formFee")) || 0,
              rates,
            }),
            method: "POST",
          });
          setNote(saved.nextMonth ? "Saved. Residents are already billed at the old price this month, so the new price starts next month." : "Saved.");
          setRents({});
          setFees({});
          await Promise.all([resource.refreshAsync(), profile.refreshAsync()]);
          // The note about next month needs reading first; anything else moves on.
          if (saved.nextMonth) onChange();
          else await onSaved();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {data.roomTypes.map((type) => (
            <label className={LABEL} key={type.roomType}>
              <span className="flex items-baseline justify-between gap-2">
                {roomTypeLabel(type.roomType)}
                {Number(rentOf(type.roomType)) > 0 ? null : <span className="text-xs font-semibold text-warning">{t("No price")}</span>}
              </span>
              <input
                className={INPUT}
                inputMode="numeric"
                onChange={(event) => setRents((current) => ({ ...current, [type.roomType]: digits(event.target.value) }))}
                placeholder="12000"
                value={rentOf(type.roomType)}
              />
            </label>
          ))}
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foreground">{t("Joining fees")}</p>
          <div className="grid grid-cols-3 gap-3">
            {FEE_FIELDS.map((item) => (
              <label className={LABEL} key={item.field}>
                {t(item.label)}
                <input
                  className={INPUT}
                  inputMode="numeric"
                  onChange={(event) => setFees((current) => ({ ...current, [item.field]: digits(event.target.value) }))}
                  placeholder="0"
                  value={feeOf(item.field)}
                />
              </label>
            ))}
          </div>
        </div>
      </SaveForm>
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
    </section>
  );
}

/* Documents --------------------------------------------------------------- */

function DocumentsStep({ kyc, onChange }: { kyc: Kyc; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<string>(DOCUMENTS[0].type);
  const t = useKycText();
  // Nobody is looking at a document until the KYC is sent: until then it is only "Added".
  const sent = !kyc.review || kyc.review.status === "SUBMITTED" || kyc.review.status === "APPROVED";
  // Images alone open the phone's gallery; with PDF in the list it opens the file manager.
  const pick = (type: string, accept: string) => {
    if (!input.current) return;
    pending.current = type;
    input.current.accept = accept;
    input.current.click();
  };
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const { confirm, confirmDialog } = useConfirm();
  // On a branch, the main hostel's papers can be attached instead of uploaded again.
  const main = useSiblingHostels().find((hostel) => !hostel.isBranch);

  async function copyFromMain(type: string) {
    if (!main) return;

    setBusy(`copy:${type}`);
    setError("");

    try {
      await browserApi(`${KYC_ENDPOINT}/copy-documents`, {
        body: JSON.stringify({ fromHostelId: main.id, kind: /pan|vat/i.test(type) ? "PAN_VAT" : "OWNER_ID" }),
        method: "POST",
      });
      onChange();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not copy it.");
    } finally {
      setBusy("");
    }
  }

  async function remove(row: Kyc["documents"][number]) {
    const ok = await confirm({
      actionLabel: "Remove",
      description: "You can upload it again any time.",
      title: `Remove ${row.fileName ?? row.type}?`,
      tone: "destructive",
    });
    if (!ok) return;

    setBusy(row.id);
    setError("");

    try {
      await browserApi(`${KYC_ENDPOINT}?documentId=${encodeURIComponent(row.id)}`, { method: "DELETE" });
      onChange();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove it.");
    } finally {
      setBusy("");
    }
  }

  async function upload(file: File) {
    const type = pending.current;

    setBusy(type);
    setError("");

    try {
      const uploaded = await uploadRegistrationDocument(file, type);

      await browserApi(KYC_ENDPOINT, {
        body: JSON.stringify({ documents: [{ ...uploaded, documentType: type }] }),
        method: "POST",
      });
      onChange();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload failed.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-5">
      {confirmDialog}
      <input
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }}
        ref={input}
        type="file"
      />
      {DOCUMENTS.map((doc) => {
        const rows = kyc.documents.filter((row) => doc.match(row.type));

        return (
          <div className="space-y-2" key={doc.type}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">{t(doc.label)}</p>
              <p className="text-xs text-muted-foreground">{t(doc.hint)}</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {rows.map((row) => {
                const image = row.fileAssetId && (row.mimeType ?? "").startsWith("image/");

                return (
                  <div className="group relative overflow-hidden rounded-xl border border-border" key={row.id}>
                    <a
                      className="block aspect-[4/3] bg-muted"
                      href={row.fileAssetId ? apiUrl(fileUrl(row.fileAssetId)) : undefined}
                      rel="noreferrer"
                      target="_blank"
                      title="Open"
                    >
                      {image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img alt={row.fileName ?? doc.label} className="size-full object-cover" src={apiUrl(fileUrl(row.fileAssetId!))} />
                      ) : (
                        <span className="flex size-full flex-col items-center justify-center gap-1 text-muted-foreground">
                          <FileText className="size-7" />
                          <span className="text-[11px] font-semibold">PDF</span>
                        </span>
                      )}
                    </a>
                    <div className="flex items-center gap-1.5 px-2 py-1.5">
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                          row.status === "APPROVED" || (row.status === "PENDING" && !sent)
                            ? "bg-brand-teal/10 text-brand-teal"
                            : row.status === "REJECTED"
                              ? "bg-destructive/10 text-destructive"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {t(row.status === "APPROVED" ? "Verified" : row.status === "REJECTED" ? "Add again" : sent ? "In review" : "Added")}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{row.fileName}</span>
                      {row.canRemove ? (
                        <button
                          aria-label={`Remove ${row.fileName ?? row.type}`}
                          className="text-muted-foreground hover:text-destructive disabled:opacity-50"
                          disabled={Boolean(busy)}
                          onClick={() => void remove(row)}
                          type="button"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                    {row.status === "REJECTED" && row.rejectionReason ? (
                      <p className="px-2 pb-2 text-[11px] text-destructive">{row.rejectionReason}</p>
                    ) : null}
                  </div>
                );
              })}
              <button
                className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border text-xs font-semibold text-muted-foreground transition hover:border-brand-teal hover:text-brand-teal disabled:opacity-60"
                disabled={Boolean(busy)}
                onClick={() => pick(doc.type, "image/*")}
                type="button"
              >
                {busy === doc.type ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-5" />}
                {busy === doc.type ? "Uploading…" : t("Add photo")}
              </button>
              {main ? (
                <button
                  className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border px-2 text-center text-xs font-semibold text-muted-foreground transition hover:border-brand-teal hover:text-brand-teal disabled:opacity-60"
                  disabled={Boolean(busy)}
                  onClick={() => void copyFromMain(doc.type)}
                  type="button"
                >
                  {busy === `copy:${doc.type}` ? <Loader2 className="size-5 animate-spin" /> : <Copy className="size-5" />}
                  {busy === `copy:${doc.type}` ? "Copying…" : "Copy from main branch"}
                </button>
              ) : null}
            </div>
            <button
              className="py-1 text-xs font-semibold text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
              disabled={Boolean(busy)}
              onClick={() => pick(doc.type, "application/pdf")}
              type="button"
            >
              {t("PDF file")}
            </button>
          </div>
        );
      })}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/* Rent payments ----------------------------------------------------------- */

type PaymentProfile = {
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankName: string | null;
  esewaId: string | null;
  khaltiId: string | null;
};

const PAYMENT_FIELDS: [keyof PaymentProfile, string, string][] = [
  ["esewaId", "eSewa ID", "98XXXXXXXX"],
  ["khaltiId", "Khalti ID", "98XXXXXXXX"],
  ["bankName", "Bank name", "e.g. Nabil Bank"],
  ["bankAccountName", "Account name", "As the bank has it"],
  ["bankAccountNumber", "Account number", "0123456789"],
];

function PaymentsStep({ onSaved }: { onSaved: () => Promise<void> }) {
  const resource = usePortalResource<{ profile: PaymentProfile }>(hostelAdminEndpoints.paymentProfile);

  if (!resource.data) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  return <PaymentWays key="loaded" onSaved={onSaved} saved={resource.data.profile} />;
}

/** Online checkout or manual payment: two buttons, and the manual form only when it is wanted. */
function PaymentWays({ onSaved, saved }: { onSaved: () => Promise<void>; saved: PaymentProfile }) {
  const href = useWorkspaceHref();
  const [manual, setManual] = useState(() => PAYMENT_FIELDS.some(([key]) => saved[key]));

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        {(["online", "manual"] as const).map((way) => {
          const Icon = way === "online" ? Zap : QrCode;

          return (
            <section className="flex flex-col gap-3 rounded-2xl border border-border p-4" key={way}>
              <Icon aria-hidden className="size-5 text-brand-teal" />
              <div className="flex-1">
                <h3 className="text-[15px] font-semibold text-foreground">{PAYMENT_WAYS[way].name}</h3>
                <p className="mt-0.5 text-[13px] text-muted-foreground">{PAYMENT_WAYS[way].text}</p>
              </div>
              {way === "online" ? (
                <Button asChild className="h-11 w-full rounded-xl">
                  <Link href={href("/hostel-admin/payment-gateways")}>{PAYMENT_WAYS.online.action}</Link>
                </Button>
              ) : (
                <Button
                  aria-expanded={manual}
                  className="h-11 w-full rounded-xl"
                  onClick={() => setManual((open) => !open)}
                  type="button"
                  variant="outline"
                >
                  {PAYMENT_WAYS.manual.action}
                </Button>
              )}
            </section>
          );
        })}
      </div>
      {manual ? <PaymentsForm onSaved={onSaved} saved={saved} /> : null}
    </div>
  );
}

function PaymentsForm({ onSaved, saved }: { onSaved: () => Promise<void>; saved: PaymentProfile }) {
  const [form, setForm] = useState<Record<keyof PaymentProfile, string>>(() => ({
    bankAccountName: saved.bankAccountName ?? "",
    bankAccountNumber: saved.bankAccountNumber ?? "",
    bankName: saved.bankName ?? "",
    esewaId: saved.esewaId ?? "",
    khaltiId: saved.khaltiId ?? "",
  }));
  const filled = Object.fromEntries(Object.entries(form).filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]));

  return (
    <SaveForm
      disabled={!form.esewaId.trim() && !form.khaltiId.trim() && !form.bankAccountNumber.trim()}
      onSave={async () => {
        await browserApi(hostelAdminEndpoints.paymentProfile, { body: JSON.stringify(filled), method: "PATCH" });
        await onSaved();
      }}
    >
      <p className="text-xs text-muted-foreground">Any one is enough. Residents see these when they pay rent.</p>
      <div className="grid gap-3">
        {PAYMENT_FIELDS.map(([key, label, placeholder]) => (
          <label className={LABEL} key={key}>
            {label}
            <input
              className={INPUT}
              inputMode={key === "bankName" || key === "bankAccountName" ? "text" : "numeric"}
              onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
              placeholder={placeholder}
              value={form[key]}
            />
          </label>
        ))}
      </div>
    </SaveForm>
  );
}

/* Opening balance --------------------------------------------------------- */

/**
 * The bank's closing balance the day they start with us, so the statement's
 * balance matches the bank (docs/FIELD_FIXES_2026_10.md §4).
 */
function OpeningStep({ onSaved }: { onSaved: () => Promise<void> }) {
  const resource = usePortalResource<{ rules: { openingBalance: { amount: number; asOf: string } | null } }>(
    "/api/v1/hostel-admin/finance/money-rules",
  );

  if (!resource.data) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  return <OpeningForm onSaved={onSaved} saved={resource.data.rules.openingBalance} />;
}

function OpeningForm({ onSaved, saved }: { onSaved: () => Promise<void>; saved: { amount: number; asOf: string } | null }) {
  const [amount, setAmount] = useState(saved ? String(saved.amount) : "");
  const [asOf, setAsOf] = useState(() => saved?.asOf ?? new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10));

  return (
    <SaveForm
      disabled={amount.trim() === "" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)}
      onSave={async () => {
        await browserApi("/api/v1/hostel-admin/finance/money-rules", {
          body: JSON.stringify({ openingBalance: { amount: Number(amount), asOf } }),
          method: "PUT",
        });
        await onSaved();
      }}
    >
      <label className={LABEL}>
        Bank balance (Rs)
        <input
          className={INPUT}
          inputMode="numeric"
          onChange={(event) => setAmount(event.target.value.replace(/[^\d-]/g, ""))}
          placeholder="250000"
          value={amount}
        />
      </label>
      <label className={LABEL}>
        On the day
        <input className={INPUT} onChange={(event) => setAsOf(event.target.value)} type="date" value={asOf} />
      </label>
      <p className="text-xs text-muted-foreground">Your statement starts from this, so it matches your bank. Use minus for an overdraft.</p>
    </SaveForm>
  );
}

/* Food -------------------------------------------------------------------- */

function FoodStep({ onChange }: { onChange: () => void }) {
  const resource = usePortalResource<{ routine: FoodRoutineView | null }>(hostelAdminEndpoints.foodRoutine);

  if (!resource.data) return <div className="h-64 animate-pulse rounded-2xl bg-muted" />;

  return (
    <FoodWeekEditor
      onSaved={async () => {
        await resource.refreshAsync();
        onChange();
      }}
      routine={resource.data.routine}
    />
  );
}

/* Rules & facilities ------------------------------------------------------ */

function RulesStep({ initial, onSaved }: { initial: string[]; onSaved: () => Promise<void> }) {
  const [text, setText] = useState(initial.join("\n"));
  const rules = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <SaveForm
      disabled={rules.length === 0}
      onSave={async () => {
        await browserApi(hostelAdminEndpoints.profile, { body: JSON.stringify({ rules }), method: "PATCH" });
        await onSaved();
      }}
    >
      <label className={LABEL}>
        <span>
          House rules <span className="font-normal text-muted-foreground">· one per line</span>
        </span>
        <textarea
          className={cn(INPUT, "h-auto min-h-40 resize-y py-2.5")}
          onChange={(event) => setText(event.target.value)}
          placeholder={"Gate closes at 10 PM\nNo smoking indoors"}
          value={text}
        />
      </label>
    </SaveForm>
  );
}

function FacilitiesStep({ initial, onSaved }: { initial: string[]; onSaved: () => Promise<void> }) {
  const [picked, setPicked] = useState<string[]>(initial);
  const [custom, setCustom] = useState("");
  const options = [...new Set([...facilityOptions, ...initial, ...picked])];
  const addCustom = () => {
    const name = custom.trim();
    if (!name) return;
    const known = options.find((option) => option.toLowerCase() === name.toLowerCase()) ?? name;
    setPicked((current) => (current.includes(known) ? current : [...current, known]));
    setCustom("");
  };

  return (
    <SaveForm
      disabled={picked.length === 0}
      onSave={async () => {
        await browserApi(hostelAdminEndpoints.profile, { body: JSON.stringify({ facilities: picked }), method: "PATCH" });
        await onSaved();
      }}
    >
      <p className="text-sm font-semibold text-foreground">
        What you offer <span className="font-normal text-muted-foreground">· {picked.length} picked</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const on = picked.includes(option);

          return (
            <button
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
                on ? "border-brand-teal bg-brand-teal text-white" : "border-border text-foreground hover:bg-muted",
              )}
              key={option}
              onClick={() => setPicked((current) => (on ? current.filter((item) => item !== option) : [...current, option]))}
              type="button"
            >
              {on ? <Check className="size-3.5" /> : null}
              {option}
            </button>
          );
        })}
      </div>
      <div className="flex items-end gap-2">
        <label className={cn(LABEL, "flex-1")}>
          Add custom facility
          <input
            className={INPUT}
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addCustom();
              }
            }}
            placeholder="Rooftop garden"
            value={custom}
          />
        </label>
        <button
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold text-foreground transition hover:bg-muted disabled:opacity-40"
          disabled={!custom.trim()}
          onClick={addCustom}
          type="button"
        >
          <Plus className="size-4" />
          Add
        </button>
      </div>
    </SaveForm>
  );
}

/* Map pin ----------------------------------------------------------------- */

type ProfileLocation = {
  address?: string;
  area?: string;
  city?: string;
  lat?: number | null;
  lng?: number | null;
  locationSource?: string;
  province?: string;
};

function LocationStep({ onSaved }: { onSaved: () => Promise<void> }) {
  const resource = usePortalResource<{ hostel: { location?: ProfileLocation } }>(hostelAdminEndpoints.profile);

  if (!resource.data) return <div className="h-80 animate-pulse rounded-2xl bg-muted" />;

  return <LocationForm onSaved={onSaved} saved={resource.data.hostel.location ?? {}} />;
}

/**
 * The pin, and the address it fills in, which can be corrected below. A pin the
 * server only guessed is where the map opens; saving needs the owner's own.
 */
function LocationForm({ onSaved, saved }: { onSaved: () => Promise<void>; saved: ProfileLocation }) {
  const t = useKycText();
  const [value, setValue] = useState<LocationPickerValue>(() => ({
    coordinates: saved.lat != null && saved.lng != null ? { lat: saved.lat, lng: saved.lng } : null,
    source: saved.locationSource === "MANUAL" ? "MANUAL" : "GEOCODED",
  }));
  const [form, setForm] = useState(() => savedAddress(saved));
  const placed = value.coordinates !== null && value.source === "MANUAL";
  const field = (key: "address" | "area" | "city", label: string) => (
    <label className={LABEL}>
      {t(label)}
      <input className={INPUT} onChange={(event) => setForm({ ...form, [key]: event.target.value })} value={form[key]} />
    </label>
  );

  return (
    <SaveForm
      disabled={!placed || form.area.trim().length < 2 || form.city.trim().length < 2}
      label={t("Save")}
      onSave={async () => {
        if (!value.coordinates) return;
        await browserApi(hostelAdminEndpoints.profile, {
          body: JSON.stringify({
            location: {
              address: form.address.trim() || undefined,
              area: form.area.trim(),
              city: form.city.trim(),
              lat: value.coordinates.lat,
              lng: value.coordinates.lng,
              locationSource: "MANUAL",
              province: form.province.trim() || undefined,
            },
          }),
          method: "PATCH",
        });
        await onSaved();
      }}
    >
      {placed ? null : <p className="text-center text-base font-semibold text-foreground">{t("Move the pin to your hostel")}</p>}
      <LocationPicker
        addressHint={[form.address, form.area, form.city].filter(Boolean).join(", ")}
        onChange={(next) => setValue({ ...next, source: "MANUAL" })}
        onResolvedAddress={(parts) => setForm((current) => addressFromPin(current, parts))}
        simple
        value={value}
      />
      {placed ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            {field("area", "Area")}
            {field("city", "City")}
          </div>
          {field("address", "Street or landmark")}
        </>
      ) : null}
    </SaveForm>
  );
}

/* Agreement ---------------------------------------------------------------- */

type Agreement = {
  intro: string;
  signed: {
    issuedAt: string | null;
    refCode: string | null;
    signature: string;
    signedAt: string;
    signerName: string;
  } | null;
  terms: { heading: string; points: string[] }[];
  title: string;
};

const AGREEMENT_ENDPOINT = `${KYC_ENDPOINT}/agreement`;

/**
 * The service agreement: read it, type your name, sign, tick. Signed again
 * freely until it is issued (on approval) — then it is final and downloadable.
 */
type AgreementWords = { intro: string; terms: { heading: string; points: string[] }[]; title: string };

/** An agreement to read before signing. `english`: a Nepali reader is told which copy is signed. */
export function AgreementText({ english, words }: { english: boolean; words: AgreementWords }) {
  const t = useKycText();

  return (
    <div className="max-h-80 space-y-3 overflow-y-auto rounded-2xl border border-border p-4 text-sm leading-relaxed">
      <p className="font-semibold">{words.title}</p>
      {english ? null : <p className="text-xs text-muted-foreground">{t("The signed copy is in English.")}</p>}
      <p className="text-muted-foreground">{words.intro}</p>
      {words.terms.map((section) => (
        <div key={section.heading}>
          <p className="font-semibold">{section.heading}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {section.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Name, drawn signature and the tick, sent to the agreement's own address. `hash`: the words that were read. */
export function SignAgreement({ endpoint, hash, onSigned }: { endpoint: string; hash?: string; onSigned: () => Promise<void> | void }) {
  const [name, setName] = useState("");
  const [signature, setSignature] = useState("");
  const [agree, setAgree] = useState(false);
  const t = useKycText();

  return (
    <SaveForm
      disabled={name.trim().length < 2 || !isSignatureComplete(signature) || !agree}
      label={t("Sign the agreement")}
      onSave={async () => {
        await browserApi(endpoint, { body: JSON.stringify({ agree, hash, signature, signerName: name.trim() }), method: "POST" });
        await onSigned();
      }}
    >
      <label className={LABEL}>
        <span>{t("Your full name")}</span>
        <input autoComplete="name" className={INPUT} onChange={(event) => setName(event.target.value)} value={name} />
      </label>
      <div className="grid gap-1.5 text-sm font-semibold">
        <span>{t("Your signature")}</span>
        <SignaturePad onChange={setSignature} value={signature} />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input checked={agree} className="mt-0.5 h-4 w-4 accent-brand-teal" onChange={(event) => setAgree(event.target.checked)} type="checkbox" />
        <span>{t("I have read this agreement and I agree to it.")}</span>
      </label>
    </SaveForm>
  );
}

function AgreementStep({ onSaved }: { onSaved: () => Promise<void> }) {
  const resource = usePortalResource<{ agreement: Agreement }>(AGREEMENT_ENDPOINT);
  const [again, setAgain] = useState(false);
  const agreement = resource.data?.agreement;
  const nepali = useGuideLang() === "ne";

  if (!agreement) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  const signed = agreement.signed;

  return (
    <div className="space-y-4">
      <AgreementText
        english={!nepali}
        words={nepali ? { intro: AGREEMENT_INTRO_NE, terms: agreementInNepali(agreement.terms), title: agreement.title } : agreement}
      />

      {signed && !again ? (
        <div className="space-y-3 rounded-2xl border border-border p-4">
          <svg aria-label={`Signature of ${signed.signerName}`} className="h-20 w-60 text-foreground" role="img" viewBox="0 0 600 200">
            <path d={signed.signature} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={5} />
          </svg>
          <p className="text-sm">
            Signed by <span className="font-semibold">{signed.signerName}</span> on {new Date(signed.signedAt).toLocaleDateString("en-GB")}
          </p>
          {signed.refCode ? (
            <button
              className={PRIMARY}
              onClick={() =>
                void downloadFile({
                  fileName: `HostelPalika-Agreement-${signed.refCode!.replace(/\//g, "-")}.pdf`,
                  label: "Agreement",
                  mimeType: "application/pdf",
                  url: `${AGREEMENT_ENDPOINT}?format=pdf`,
                })
              }
              type="button"
            >
              Download agreement {signed.refCode}
            </button>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">We email you the signed PDF when your KYC is approved.</p>
              <button className="text-sm font-semibold text-brand-teal" onClick={() => setAgain(true)} type="button">
                Sign again
              </button>
            </>
          )}
        </div>
      ) : (
        <SignAgreement
          endpoint={AGREEMENT_ENDPOINT}
          onSigned={async () => {
            setAgain(false);
            resource.refresh();
            await onSaved();
          }}
        />
      )}
    </div>
  );
}
