"use client";

import {
  Check,
  Home,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
  X,
} from "@/components/icons";
import {
  memo,
  useCallback,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ProfileCheck, profileScore } from "@hostel/shared/constants/profile-score";

import { EmptyState, Input, Select, TextArea } from "@/app/_components/shared-ui";
import {
  LocationPicker,
  type LocationPickerValue,
} from "@/components/maps/location-picker";
import { facilityOptions } from "@/app/_components/registration-fields";
import { BacklinkPanel } from "@/app/_components/backlink-panel";
import { RoomPhotosSection } from "@/app/_components/room-types-panel";
import { useMediaViewer } from "@/components/media-viewer";
import { useClientBrand } from "@/components/site-config-provider";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { photosOfKind } from "@/lib/hostel-photos";
import { acceptAttribute } from "@/lib/uploads/accepts";
import { uploadFile, uploadFiles } from "@/lib/uploads/uploader";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import type { GlyphName } from "@/components/glyph";
import { SectionPanes } from "@/components/section-panes";
import {
  csvField,
  DemoDataBadge,
  field,
  Hostel,
  Message,
  numberField,
  optionalField,
  PageHeader,
} from "./core-portal-shared";

const NAME_CHANGE_LIMIT = 2;
const PHOTO_LIMITS = { EXTERIOR: 3, INTERIOR: 20 } as const;

/** The address inputs, controlled so the map picker can write into them. */
type AddressFields = {
  address: string;
  area: string;
  city: string;
  province: string;
};

type SectionId =
  | "overview"
  | "identity"
  | "location"
  | "contact"
  | "photos"
  | "link"
  | "requests";

type SectionDef = {
  description: string;
  glyph: GlyphName;
  group: number;
  id: SectionId;
  keywords: string;
  label: string;
};

/**
 * Order matters — this is the left rail, read top to bottom as "what is this
 * hostel / where is it / how do we reach it / what does it look like".
 *
 * **Rooms & Pricing and Food used to sit between Contact and Photos.** Both were
 * a second, weaker copy of a screen that already owns the data — room types and
 * rent belong to Rooms & Beds and the fee schedule, meals to Food & Menu — and
 * two editors for one field is how the two disagree. Facilities and house rules
 * were the only things in either section with no other home, so they moved up
 * into Identity rather than leaving with it.
 */
const SECTIONS: SectionDef[] = [
  {
    description: "What the platform has on file.",
    glyph: "dashboard",
    group: 0,
    keywords: "status floors rooms beds summary",
    id: "overview",
    label: "Overview",
  },
  {
    description: "Name, building details, facilities and rules for your listing.",
    glyph: "business",
    group: 1,
    keywords: "name type facilities rules description pan arrival gate",
    id: "identity",
    label: "Identity",
  },
  {
    description: "Address and the exact map pin seekers navigate to.",
    glyph: "location",
    group: 1,
    keywords: "address area city map pin",
    id: "location",
    label: "Location",
  },
  {
    description: "How enquiring students and parents reach you.",
    glyph: "call",
    group: 1,
    keywords: "phone email",
    id: "contact",
    label: "Contact",
  },
  {
    description: "Exterior and interior photos for the public gallery.",
    glyph: "images",
    group: 1,
    keywords: "gallery exterior interior pictures",
    id: "photos",
    label: "Photos",
  },
  {
    description: "Link your own website or page here to rank higher.",
    glyph: "link",
    group: 1,
    keywords: "backlink website facebook seo google link",
    id: "link",
    label: "Link to Us",
  },
  {
    description: "Changes the platform team has to verify before they apply.",
    glyph: "shield-alert",
    group: 2,
    keywords: "rename owner name email request",
    id: "requests",
    label: "Locked Changes",
  },
];

/** Where each Hostel KYC step that links here lands. */
const KYC_SECTION: Record<string, SectionId> = {
  details: "location",
  facilities: "identity",
  location: "location",
  photos: "photos",
  rules: "identity",
};

/** Label, value, then where it is edited (a section or another screen) and that box's name. */
type OverviewRow = [label: string, value: ReactNode, goes?: SectionId | `/${string}`, name?: string];
const ROOMS_PAGE = "/hostel-admin/rooms";
const EDIT_LINK = "text-xs font-semibold text-primary hover:underline";

/** Sections whose fields belong to the single profile form and one save press. */
const FORM_SECTIONS = new Set<SectionId>(["identity", "location", "contact"]);

/**
 * A file the admin just picked, rendered from a local object URL so the grid
 * fills in on click. It blurs under a spinner until its upload lands.
 */
type PendingPhoto = {
  id: string;
  previewUrl: string;
  uploaded?: boolean;
};

/**
 * One block inside the right-hand panel. Inactive blocks stay mounted but
 * hidden so their inputs remain part of the form — switching sections must
 * never quietly drop edits the admin already typed elsewhere.
 */
function SectionBody({
  active,
  children,
  kyc,
  section,
}: {
  active: boolean;
  children: ReactNode;
  /** The Hostel KYC step this block fills in (`kyc-focus.tsx`). */
  kyc?: string;
  section: SectionDef;
}) {
  return (
    <div className={active ? "space-y-4" : "hidden"} data-kyc={kyc} hidden={!active}>
      <div>
        <h2 className="font-heading text-[17px] font-bold tracking-tight text-foreground">
          {section.label}
        </h2>
        <p className="mt-0.5 text-[12.5px] text-muted-foreground">
          {section.description}
        </p>
      </div>
      {children}
    </div>
  );
}

/** Groups related settings rows under a quiet heading. */
function FieldGroup({
  children,
  hint,
  kyc,
  title,
}: {
  children: ReactNode;
  hint?: string;
  /** The Hostel KYC step this group fills in (`kyc-focus.tsx`). */
  kyc?: string;
  title: string;
}) {
  return (
    <div data-kyc={kyc}>
      <h3 className="text-sm font-bold text-foreground">{title}</h3>
      {hint ? (
        <p className="mt-0.5 text-xs font-medium text-muted-foreground">{hint}</p>
      ) : null}
      <div className="mt-1">{children}</div>
    </div>
  );
}

/**
 * One settings line: label and description on the left, the control on the
 * right, separated from its neighbours by a hairline. Stacks on narrow screens
 * so the control never gets squeezed.
 */
function SettingsRow({
  children,
  description,
  label,
}: {
  children: ReactNode;
  description?: ReactNode;
  label: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-b border-border/60 py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="sm:max-w-[52%]">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {description ? (
          <p className="mt-0.5 text-xs font-normal text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      <div className="w-full sm:w-[300px] sm:shrink-0">{children}</div>
    </div>
  );
}

/**
 * A settings line whose control needs the full width (long text, the map).
 * Same hairline rhythm as SettingsRow, but stacked.
 */
function SettingsBlock({
  children,
  description,
  label,
}: {
  children: ReactNode;
  description?: ReactNode;
  label: ReactNode;
}) {
  return (
    <div className="border-b border-border/60 py-3.5 last:border-b-0">
      <p className="text-sm font-medium text-foreground">{label}</p>
      {description ? (
        <p className="mt-0.5 text-xs font-normal text-muted-foreground">{description}</p>
      ) : null}
      <div className="mt-3">{children}</div>
    </div>
  );
}

/**
 * A list of short items shown as boxes, the way the KYC steps show them.
 * Suggestions are toggle pills; anything else is a removable chip. The value
 * rides in a hidden input so the page's one FormData save (csvField) is
 * unchanged — which is why a comma in the typed text splits it into two items.
 */
function ChipsField({
  addLabel,
  initial,
  name,
  placeholder,
  suggestions = [],
}: {
  addLabel: string;
  initial: string[];
  name: string;
  placeholder: string;
  suggestions?: string[];
}) {
  const [picked, setPicked] = useState(initial);
  const [draft, setDraft] = useState("");
  const options = [...new Set([...suggestions, ...picked])];
  const toggle = (item: string) =>
    setPicked((cur) => (cur.includes(item) ? cur.filter((i) => i !== item) : [...cur, item]));
  const add = () => {
    const items = draft.split(",").map((i) => i.trim()).filter(Boolean);
    if (!items.length) return;
    setPicked((cur) => {
      const next = [...cur];
      for (const item of items) {
        const known = options.find((o) => o.toLowerCase() === item.toLowerCase()) ?? item;
        if (!next.includes(known)) next.push(known);
      }
      return next;
    });
    setDraft("");
  };

  return (
    <div className="space-y-3">
      <input name={name} type="hidden" value={picked.join(", ")} />
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const on = picked.includes(option);

          return (
            <button
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${on ? "border-brand-teal bg-brand-teal text-white" : "border-border text-foreground hover:bg-muted"}`}
              key={option}
              onClick={() => toggle(option)}
              type="button"
            >
              {on ? <Check className="size-3.5" /> : null}
              {option}
              {on && !suggestions.includes(option) ? <X className="size-3.5 opacity-80" /> : null}
            </button>
          );
        })}
      </div>
      <div className="flex gap-2">
        <input
          aria-label={addLabel}
          className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-brand-teal"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          value={draft}
        />
        <button
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold transition hover:bg-muted disabled:opacity-40"
          disabled={!draft.trim()}
          onClick={add}
          type="button"
        >
          <Plus className="size-4" />
          Add
        </button>
      </div>
    </div>
  );
}

export const HostelAdminProfilePageContent = memo(
  function HostelAdminProfilePageContent() {
    const [actionMessage, setActionMessage] = useState("");
    const [saving, setSaving] = useState(false);
    /** The gate photo being edited; `undefined` until touched = the saved one. */
    const [gatePhoto, setGatePhoto] = useState<string | undefined>(undefined);
    const [gateUploading, setGateUploading] = useState(false);
    const [uploadingKind, setUploadingKind] = useState<"" | "EXTERIOR" | "INTERIOR">("");
    const [pendingByKind, setPendingByKind] = useState<Record<string, PendingPhoto[]>>(
      {},
    );
    // Photos whose delete is in flight — mirrored on the upload treatment, so a
    // removal blurs under a spinner instead of sitting crisp until the round trip.
    const [deletingIds, setDeletingIds] = useState<string[]>([]);
    const { open: openViewer } = useMediaViewer();
    const [sendingRequest, setSendingRequest] = useState(false);
    const client = useClientBrand();
    const searchParams = useSearchParams();
    // Sent here by a Hostel KYC step (`?kyc=`): open the section it fills in.
    const [activeSection, setActiveSection] = useState<SectionId>(
      () =>
        KYC_SECTION[searchParams.get("kyc") ?? ""] ??
        SECTIONS.find((section) => section.id === searchParams.get("section"))?.id ??
        "overview",
    );
    // The admin's unsaved pin, tagged with the hostel it belongs to so a
    // workspace switch cannot carry one hostel's marker onto another.
    const [pinOverride, setPinOverride] = useState<{
      hostelId: string;
      value: LocationPickerValue;
    } | null>(null);
    // The address fields are controlled so the location picker can write into
    // them — placing the pin from a map link or a search result rewrites the
    // address text, otherwise the listing says one place and the map shows
    // another. Same hostel-tagged shape as the pin, for the same reason.
    const [addressDraft, setAddressDraft] = useState<{
      fields: AddressFields;
      hostelId: string;
    } | null>(null);

    // Same cache entry as the Rooms & Beds and Fee Plans screens.
    const profileResource = usePortalResource<{ hostel: Hostel }>(
      hostelAdminEndpoints.profile,
      { errorMessage: "Could not load profile." },
    );

    const hostel = profileResource.data?.hostel ?? null;
    const message = actionMessage || profileResource.message;
    const { refreshAsync: reloadProfile } = profileResource;

    const hostelId = hostel?.id;
    const savedLat = hostel?.location?.lat;
    const savedLng = hostel?.location?.lng;
    const savedSource = hostel?.location?.locationSource;

    // What the picker shows: the admin's unsaved pin if there is one, otherwise
    // whatever the server has. Derived rather than copied into state by an
    // effect, so a background refetch can never silently discard an unsaved drag.
    const location: LocationPickerValue = useMemo(() => {
      if (pinOverride && pinOverride.hostelId === hostelId) {
        return pinOverride.value;
      }

      return {
        coordinates:
          savedLat != null && savedLng != null ? { lat: savedLat, lng: savedLng } : null,
        source: savedSource === "MANUAL" ? "MANUAL" : "GEOCODED",
      };
    }, [hostelId, pinOverride, savedLat, savedLng, savedSource]);

    const setLocation = useCallback(
      (value: LocationPickerValue) => {
        if (hostelId) {
          setPinOverride({ hostelId, value });
        }
      },
      [hostelId],
    );

    // Same derivation as the pin: the admin's unsaved edits if there are any,
    // otherwise the server's copy.
    const savedAddress = hostel?.location;
    const addressFields: AddressFields = useMemo(() => {
      if (addressDraft && addressDraft.hostelId === hostelId) {
        return addressDraft.fields;
      }

      return {
        address: savedAddress?.address ?? "",
        area: savedAddress?.area ?? "",
        city: savedAddress?.city ?? "",
        province: savedAddress?.province ?? "",
      };
    }, [addressDraft, hostelId, savedAddress]);

    const editAddress = useCallback(
      (patch: Partial<AddressFields>) => {
        if (!hostelId) {
          return;
        }
        setAddressDraft((previous) => ({
          fields: {
            ...(previous && previous.hostelId === hostelId
              ? previous.fields
              : {
                  address: savedAddress?.address ?? "",
                  area: savedAddress?.area ?? "",
                  city: savedAddress?.city ?? "",
                  province: savedAddress?.province ?? "",
                }),
            ...patch,
          },
          hostelId,
        }));
      },
      [hostelId, savedAddress],
    );

    /**
     * Address parts the picker resolved for the pin. Only the parts the geocoder
     * actually returned are written — a provider that knows the city but not the
     * street must not blank out a street the admin typed themselves.
     */
    const applyResolvedAddress = useCallback(
      (parts: { address?: string; area?: string; city?: string; province?: string }) => {
        const patch: Partial<AddressFields> = {};
        for (const key of ["address", "area", "city", "province"] as const) {
          const value = parts[key]?.trim();
          if (value) {
            patch[key] = value;
          }
        }

        if (Object.keys(patch).length > 0) {
          editAddress(patch);
        }
      },
      [editAddress],
    );

    const nameLocked = useMemo(
      () =>
        hostel != null &&
        ["APPROVED", "PUBLISHED"].includes(hostel.status ?? "") &&
        (hostel.nameChangeCount ?? 0) >= NAME_CHANGE_LIMIT,
      [hostel],
    );

    // ROOM photos belong to a room type and are managed on the Rooms & Beds
    // screen, so they stay out of both grids here.
    const photosByKind = useMemo(
      () => ({
        EXTERIOR: photosOfKind(hostel?.photos, "EXTERIOR"),
        INTERIOR: photosOfKind(hostel?.photos, "INTERIOR"),
      }),
      [hostel],
    );

    // Seeds the location search box. Deduplicated because admins routinely put
    // the same word in `address` and `area` ("Narephat, Narephat, Kathmandu")
    // and geocoders return nothing at all for the repeated form.
    const addressHint = useMemo(() => {
      const seen = new Set<string>();

      return [
        addressFields.address,
        addressFields.area,
        addressFields.city,
        addressFields.province,
        "Nepal",
      ]
        .map((part) => part?.trim())
        .filter((part): part is string => {
          const key = part?.toLowerCase();
          if (!part || !key || seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        })
        .join(", ");
    }, [addressFields]);

    const uploadPhotos = useCallback(
      async (
        event: ChangeEvent<HTMLInputElement>,
        kind: "EXTERIOR" | "INTERIOR",
        freeSlots: number,
      ) => {
        const chosen = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        if (chosen.length === 0) return;

        // Trim to what still fits rather than letting the server reject the tail
        // of the batch one 422 at a time.
        const files = chosen.slice(0, freeSlots);
        const skipped = chosen.length - files.length;
        const noun = kind === "EXTERIOR" ? "Exterior" : "Interior";

        // Show the picked files straight away, blurred under a spinner, so the
        // grid reacts to the click instead of to the round trip.
        const pending: PendingPhoto[] = files.map((file) => ({
          id: crypto.randomUUID(),
          previewUrl: URL.createObjectURL(file),
        }));

        setPendingByKind((prev) => ({ ...prev, [kind]: pending }));
        setUploadingKind(kind);
        try {
          let added = 0;

          // One file at a time so each preview sharpens as its own upload lands,
          // rather than the whole batch clearing at once. uploadFiles registers
          // every file with the global upload store, so the always-mounted
          // toaster still shows byte-level progress.
          for (const [index, file] of files.entries()) {
            const [outcome] = await uploadFiles([file], {
              accessLevel: "PUBLIC",
              kind: "image",
              label: `${noun} photo`,
              scope: `hostel-photos:${kind}`,
              // Failures already toast; the summary below covers the successes.
              silent: true,
            });

            if (!outcome?.ok || !outcome.result.assetId) {
              // A file that failed should stop pretending it is on its way.
              setPendingByKind((prev) => ({
                ...prev,
                [kind]: (prev[kind] ?? []).filter(
                  (item) => item.id !== pending[index].id,
                ),
              }));
              URL.revokeObjectURL(pending[index].previewUrl);
              continue;
            }

            await browserApi(`${hostelAdminEndpoints.profile}/photos`, {
              body: JSON.stringify({
                fileAssetId: outcome.result.assetId,
                kind,
                // Relative on purpose: this string is persisted, and an origin
                // baked in here follows the photo forever. Uploads made from a
                // dev machine stored http://localhost:3000/... and every
                // visitor to production then requested images from their own
                // machine. The path resolves against whatever host serves it.
                url: `/api/v1/files/${outcome.result.assetId}/url`,
              }),
              method: "POST",
            });
            added += 1;

            // Drop the blur — this one is stored, even though the refreshed list
            // has not come back yet.
            setPendingByKind((prev) => ({
              ...prev,
              [kind]: (prev[kind] ?? []).map((item) =>
                item.id === pending[index].id ? { ...item, uploaded: true } : item,
              ),
            }));
          }

          setActionMessage(
            [
              added > 0
                ? `Added ${added} ${noun.toLowerCase()} photo(s).`
                : `No ${noun.toLowerCase()} photos were added.`,
              skipped > 0
                ? `${skipped} skipped — at most ${PHOTO_LIMITS[kind]} ${noun.toLowerCase()} photo(s).`
                : "",
            ]
              .filter(Boolean)
              .join(" "),
          );
          await reloadProfile();
        } catch (error) {
          setActionMessage(
            error instanceof Error ? error.message : "Could not upload photos.",
          );
        } finally {
          // The stored photos are on screen now, so the local previews can go.
          setPendingByKind((prev) => {
            const next = { ...prev };
            delete next[kind];
            return next;
          });
          for (const item of pending) {
            URL.revokeObjectURL(item.previewUrl);
          }
          setUploadingKind("");
        }
      },
      [reloadProfile],
    );

    const deletePhoto = useCallback(
      async (photoId?: string) => {
        if (!photoId) return;
        setDeletingIds((prev) => (prev.includes(photoId) ? prev : [...prev, photoId]));
        try {
          await browserApi(`${hostelAdminEndpoints.profile}/photos/${photoId}`, {
            method: "DELETE",
          });
          setActionMessage("Photo removed.");
          await reloadProfile();
        } catch (error) {
          setActionMessage(
            error instanceof Error ? error.message : "Could not remove photo.",
          );
        } finally {
          // The refreshed list has dropped it by now; a failed delete gets its
          // photo back sharp and clickable.
          setDeletingIds((prev) => prev.filter((id) => id !== photoId));
        }
      },
      [reloadProfile],
    );

    const sendChangeRequest = useCallback(async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);

      setSendingRequest(true);
      try {
        await browserApi(`${hostelAdminEndpoints.profile}/change-request`, {
          body: JSON.stringify({
            changeType: field(form, "changeType"),
            reason: optionalField(form, "reason"),
            requestedValue: field(form, "requestedValue"),
          }),
          method: "POST",
        });
        formElement.reset();
        setActionMessage(
          "Change request sent to the platform team. You'll get an email once it's applied.",
        );
      } catch (error) {
        setActionMessage(
          error instanceof Error ? error.message : "Could not send the change request.",
        );
      } finally {
        setSendingRequest(false);
      }
    }, []);

    /** Opens the section that edits a fact and puts the cursor in its box. */
    const editField = useCallback((section: SectionId, name?: string) => {
      setActiveSection(section);
      if (!name) return;
      // After the section is on screen: a hidden box cannot take focus.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const box = document.querySelector<HTMLElement>(`form [name="${name}"]`);
          box?.scrollIntoView({ block: "center" });
          box?.focus({ preventScroll: true });
        }),
      );
    }, []);

    const savedGatePhoto = hostel?.arrivalGuide?.photoUrl ?? "";

    const save = useCallback(
      async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);

        // Inactive sections are hidden rather than unmounted, and the browser
        // cannot focus a hidden `required` input to complain about it. So the
        // required checks live here, and a failure jumps to the guilty section.
        const requiredFields: Array<[SectionId, string, string]> = [
          ...(nameLocked
            ? []
            : ([["identity", "name", "Hostel name"]] as Array<
                [SectionId, string, string]
              >)),
          ["location", "area", "Area"],
          ["location", "city", "City"],
        ];

        for (const [section, name, label] of requiredFields) {
          if (!String(form.get(name) ?? "").trim()) {
            setActiveSection(section);
            setActionMessage(`${label} is required.`);
            return;
          }
        }

        setSaving(true);
        try {
          await browserApi(hostelAdminEndpoints.profile, {
            body: JSON.stringify({
              contact: {
                email: optionalField(form, "email"),
                phone: optionalField(form, "phone"),
              },
              description: optionalField(form, "description"),
              facilities: csvField(form, "facilities"),
              hostelType: field(form, "hostelType"),
              location: {
                // Sent even when empty: the server merges location field by
                // field, and an empty string is how a cleared one reaches it.
                address: field(form, "address"),
                area: field(form, "area"),
                city: field(form, "city"),
                province: field(form, "province"),
                // Sending the pin with locationSource=MANUAL is what stops the
                // server re-geocoding it back to the area centroid.
                ...(location.coordinates
                  ? {
                      lat: location.coordinates.lat,
                      lng: location.coordinates.lng,
                      locationSource: location.source,
                    }
                  : {}),
              },
              ...(nameLocked ? {} : { name: field(form, "name") }),
              /*
                **`food`, `pricing` and `roomTypes` are deliberately not sent.**
                Their inputs left with the Rooms & Pricing and Food sections, and
                every key in this body is written unconditionally — so keeping
                them here would post an empty room-type list, a blank rent range
                and `hasVeg: false` on every save, quietly wiping fields this form
                no longer even shows. The PATCH schema makes each one optional,
                so omitting them leaves what the hostel already has.
              */
              arrivalGuide: {
                note: field(form, "arrivalNote") ?? "",
                photoUrl: gatePhoto ?? savedGatePhoto,
              },
              rules: csvField(form, "rules"),
              totalFloors: numberField(form, "totalFloors"),
              // Written once: the box only shows while empty, and the server ignores a second.
              ...(field(form, "panNumber")
                ? { panNumber: field(form, "panNumber")?.replace(/\s/g, "") }
                : {}),
            }),
            method: "PATCH",
          });
          setActionMessage("Profile saved.");
          await reloadProfile();
        } catch (error) {
          setActionMessage(
            error instanceof Error ? error.message : "Could not save profile.",
          );
        } finally {
          setSaving(false);
        }
      },
      [gatePhoto, location, nameLocked, reloadProfile, savedGatePhoto],
    );

    const sectionById = useMemo(
      () =>
        Object.fromEntries(SECTIONS.map((section) => [section.id, section])) as Record<
          SectionId,
          SectionDef
        >,
      [],
    );

    if (!hostel) {
      return (
        <div className="mx-auto max-w-[1100px] space-y-6">
          <PageHeader
            description="Your listing, shown publicly after approval."
            icon={Home}
            title="Hostel Profile"
          />
          <Message value={message} />
          <EmptyState label="Profile is not loaded." />
        </div>
      );
    }

    return (
      <div className="mx-auto max-w-[1448px] space-y-5">
        <PageHeader
          description="Your listing, shown publicly after approval."
          icon={Home}
          title="Hostel Profile"
        />
        <Message value={message} />
        {hostel.isDemoData ? <DemoDataBadge label={hostel.demoDataLabel} /> : null}
        <ProfileChecklist hostel={hostel} onSection={(id) => setActiveSection(id)} />

        <SectionPanes chosen={activeSection} onChoose={(id) => setActiveSection(id as SectionId)} sections={client ? SECTIONS.filter((section) => section.id !== "link") : SECTIONS}>
            <div className={activeSection === "overview" ? "" : "hidden"}>
              <SectionBody active section={sectionById.overview}>
                {([
                  {
                    rows: [
                      ["Hostel name", hostel.name, nameLocked ? "requests" : "identity", "name"],
                      ["Status", (hostel.status ?? "—").replaceAll("_", " ")],
                      ["Type", (hostel.hostelType ?? "—").replaceAll("_", " "), "identity", "hostelType"],
                      ["Public page", hostel.slug ? `/${hostel.slug}` : "—"],
                      ["PAN / VAT", hostel.panNumber || "Not given", hostel.panNumber ? undefined : "identity", "panNumber"],
                      ["Name changes", `${hostel.nameChangeCount ?? 0} of ${NAME_CHANGE_LIMIT}`],
                      ["Description", hostel.description || "Not written yet", "identity", "description"],
                    ],
                    title: "Listing",
                  },
                  {
                    rows: [
                      ["Floors", hostel.totalFloors ?? 0, "identity", "totalFloors"],
                      ["Rooms", hostel.capacitySummary?.totalRooms ?? 0, ROOMS_PAGE],
                      ["Beds", hostel.capacitySummary?.totalBeds ?? 0, ROOMS_PAGE],
                      ["Beds free", hostel.capacitySummary?.vacantBeds ?? 0, ROOMS_PAGE],
                      ["Room types", hostel.roomTypes.join(", ") || "None yet", ROOMS_PAGE],
                      ["Facilities", hostel.facilities.join(", ") || "None yet", "identity"],
                      ["House rules", hostel.rules.join(", ") || "None yet", "identity"],
                    ],
                    title: "Building",
                  },
                  {
                    rows: [
                      [
                        "Address",
                        [hostel.location?.address, hostel.location?.area, hostel.location?.city].filter(Boolean).join(", ") || "No address yet",
                        "location",
                        "area",
                      ],
                      [
                        "Map pin",
                        hostel.location?.lat != null && hostel.location?.lng != null
                          ? `${hostel.location.lat.toFixed(5)}, ${hostel.location.lng.toFixed(5)} · ${
                              hostel.location.locationSource === "MANUAL" ? "placed by you" : "estimated"
                            }`
                          : "Not set",
                        "location",
                      ],
                      ["Phone", hostel.contact?.phone || "No phone", "contact", "phone"],
                      ["Email", hostel.contact?.email || "No email", "contact", "email"],
                    ],
                    title: "Reach",
                  },
                ] as { rows: OverviewRow[]; title: string }[]).map((group) => (
                  <FieldGroup key={group.title} title={group.title}>
                    {group.rows.map(([label, value, goes, name]) => (
                      <div
                        className="flex items-start justify-between gap-6 border-b border-border/60 py-3 text-[13.5px] last:border-b-0"
                        key={label}
                      >
                        <span className="shrink-0 text-muted-foreground">{label}</span>
                        <span className="min-w-0 break-words text-right font-medium text-foreground">
                          <span className="line-clamp-3">{value}</span>
                          {!goes ? null : goes.startsWith("/") ? (
                            <Link aria-label={`Edit ${label}`} className={EDIT_LINK} href={goes}>
                              Edit
                            </Link>
                          ) : (
                            <button aria-label={`Edit ${label}`} className={EDIT_LINK} onClick={() => editField(goes as SectionId, name)} type="button">
                              Edit
                            </button>
                          )}
                        </span>
                      </div>
                    ))}
                  </FieldGroup>
                ))}
              </SectionBody>
            </div>

            <div className={FORM_SECTIONS.has(activeSection) ? "" : "hidden"}>
              <form className="space-y-4" key={hostel.id} onSubmit={save}>
                <SectionBody
                  active={activeSection === "identity"}
                  section={sectionById.identity}
                >
                  <FieldGroup title="Listing">
                    <SettingsRow
                      description={
                        nameLocked
                          ? "Locked — use Locked Changes to request a rename."
                          : ["APPROVED", "PUBLISHED"].includes(hostel.status ?? "")
                            ? `${NAME_CHANGE_LIMIT - (hostel.nameChangeCount ?? 0)} name change(s) left after approval.`
                            : "Shown as the title of your public listing."
                      }
                      label="Hostel name"
                    >
                      {nameLocked ? (
                        <p className="flex h-11 items-center rounded-md border border-border bg-muted/40 px-3 text-sm text-muted-foreground">
                          {hostel.name}
                        </p>
                      ) : (
                        <Input defaultValue={hostel.name} label={null} name="name" />
                      )}
                    </SettingsRow>

                    <SettingsRow description="Who the hostel accommodates." label="Type">
                      <Select
                        defaultValue={hostel.hostelType}
                        label=""
                        name="hostelType"
                        required
                      >
                        {["BOYS", "GIRLS", "CO_LIVING"].map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </Select>
                    </SettingsRow>

                    <SettingsRow
                      description="Building detail only — rooms are managed as one list."
                      label="Number of floors"
                    >
                      <Input
                        defaultValue={hostel.totalFloors ?? 0}
                        label={null}
                        min="0"
                        name="totalFloors"
                        type="number"
                      />
                    </SettingsRow>

                    <SettingsRow
                      description={
                        hostel.panNumber
                          ? "Set. Branches must match it — ask us to correct a mistake."
                          : "Nine digits, from your PAN/VAT certificate. Set once; branches must match it."
                      }
                      label="PAN/VAT number"
                    >
                      {hostel.panNumber ? (
                        <p className="font-mono text-sm font-semibold text-foreground">{hostel.panNumber}</p>
                      ) : (
                        <Input label={null} name="panNumber" placeholder="601234567" />
                      )}
                    </SettingsRow>

                    <SettingsBlock
                      description="A short paragraph seekers read before enquiring."
                      label="Description"
                    >
                      <TextArea
                        defaultValue={hostel.description}
                        label=""
                        name="description"
                      />
                    </SettingsBlock>
                  </FieldGroup>

                  {/*
                    These two came off the Rooms & Pricing section when it was
                    removed, and they are here rather than gone because neither
                    is about rooms or about money: they are listing copy, and
                    this form is the only place in the portal that edits them.
                    Room types and the rent range left with that section — those
                    are owned by Rooms & Beds and by the fee schedule.
                  */}
                  <FieldGroup
                    hint="Comma separated. These drive the filters seekers use."
                    kyc="facilities rules"
                    title="What you offer"
                  >
                    <SettingsBlock
                      description="Tap to switch on or off, or add your own."
                      label="Facilities"
                    >
                      <ChipsField
                        addLabel="Add custom facility"
                        initial={hostel.facilities}
                        name="facilities"
                        placeholder="Rooftop garden"
                        suggestions={facilityOptions}
                      />
                    </SettingsBlock>
                    <SettingsBlock
                      description="One box per rule. Add as many as you need."
                      label="House rules"
                    >
                      <ChipsField
                        addLabel="Add house rule"
                        initial={hostel.rules}
                        name="rules"
                        placeholder="Gate closes at 10 PM"
                      />
                    </SettingsBlock>
                  </FieldGroup>
                </SectionBody>

                <SectionBody
                  active={activeSection === "location"}
                  section={sectionById.location}
                >
                  <FieldGroup
                    hint="Used for search and filtering, and as the starting guess for the map pin."
                    kyc="details"
                    title="Address"
                  >
                    <SettingsRow
                      description="The locality seekers filter by."
                      label="Area"
                    >
                      <Input
                        label={null}
                        name="area"
                        onChange={(event) => editAddress({ area: event.target.value })}
                        placeholder="e.g. Balkumari"
                        value={addressFields.area}
                      />
                    </SettingsRow>
                    <SettingsRow label="City">
                      <Input
                        label={null}
                        name="city"
                        onChange={(event) => editAddress({ city: event.target.value })}
                        placeholder="e.g. Lalitpur"
                        value={addressFields.city}
                      />
                    </SettingsRow>
                    <SettingsRow
                      description="Improves geocoding accuracy."
                      label="Province"
                    >
                      <Input
                        label={null}
                        name="province"
                        onChange={(event) =>
                          editAddress({ province: event.target.value })
                        }
                        placeholder="e.g. Bagmati"
                        value={addressFields.province}
                      />
                    </SettingsRow>
                    <SettingsRow
                      description="Street or tole, plus a landmark if there is one."
                      label="Street address"
                    >
                      <Input
                        label={null}
                        name="address"
                        onChange={(event) => editAddress({ address: event.target.value })}
                        value={addressFields.address}
                      />
                    </SettingsRow>
                  </FieldGroup>

                  <FieldGroup
                    hint="This pin — not the address text — is what the public map shows, and what nearby colleges, hospitals and parks are measured from."
                    kyc="location"
                    title="Exact map pin"
                  >
                    <SettingsBlock
                      description="Paste your Google Maps link, search for your hostel, use your current location while standing at the building, or drag the marker onto your gate. Placing the pin updates the address above."
                      label="Place your hostel"
                    >
                      <LocationPicker
                        addressHint={addressHint}
                        onChange={setLocation}
                        onResolvedAddress={applyResolvedAddress}
                        value={location}
                      />
                      {location.source !== "MANUAL" ? (
                        <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-foreground">
                          This pin was estimated from your address, so it may sit in the
                          middle of the neighbourhood rather than on your building. Place
                          it yourself for an accurate listing.
                        </p>
                      ) : null}
                    </SettingsBlock>
                  </FieldGroup>

                  {/*
                    "Find the gate": the app's map shows this within 200 m of
                    the hostel and reads the note out on arrival.
                  */}
                  <FieldGroup
                    hint="Kathmandu addresses stop a few lanes short. A landmark and a photo of the door get visitors the last fifty metres."
                    title="Finding the gate"
                  >
                    <SettingsBlock
                      description="Up to 240 characters — what a visitor sees, e.g. blue gate beside Bhatbhateni."
                      label="How to spot it"
                    >
                      <TextArea
                        defaultValue={hostel.arrivalGuide?.note ?? ""}
                        label=""
                        name="arrivalNote"
                      />
                    </SettingsBlock>
                    <SettingsBlock description="One photo of the entrance." label="Gate photo">
                      {(gatePhoto ?? hostel.arrivalGuide?.photoUrl) ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          alt="The hostel's gate"
                          className="mb-2 h-40 w-full rounded-xl object-cover"
                          src={gatePhoto ?? hostel.arrivalGuide?.photoUrl}
                        />
                      ) : null}
                      <div className="flex gap-2">
                        <label className="inline-flex cursor-pointer items-center rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted">
                          {gateUploading
                            ? "Uploading…"
                            : (gatePhoto ?? hostel.arrivalGuide?.photoUrl)
                              ? "Change photo"
                              : "Add a photo"}
                          <input
                            accept="image/*"
                            className="sr-only"
                            disabled={gateUploading}
                            onChange={async (event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              if (!file) return;
                              setGateUploading(true);
                              try {
                                const uploaded = await uploadFile(file, {
                                  kind: "image",
                                  label: "Gate photo",
                                  target: "public",
                                  visibility: "public",
                                });
                                if (uploaded?.url) setGatePhoto(uploaded.url);
                              } finally {
                                setGateUploading(false);
                              }
                            }}
                            type="file"
                          />
                        </label>
                        {(gatePhoto ?? hostel.arrivalGuide?.photoUrl) ? (
                          <button
                            className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted"
                            onClick={() => setGatePhoto("")}
                            type="button"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    </SettingsBlock>
                  </FieldGroup>
                </SectionBody>

                <SectionBody
                  active={activeSection === "contact"}
                  section={sectionById.contact}
                >
                  <FieldGroup
                    hint="Shown on your public listing and used for enquiry replies."
                    title="Public contact"
                  >
                    <SettingsRow
                      description="The only number published on your listing."
                      label="Phone"
                    >
                      <Input
                        defaultValue={hostel.contact?.phone}
                        label={null}
                        name="phone"
                      />
                    </SettingsRow>
                    <SettingsRow
                      description="Used for enquiry replies, never shown publicly."
                      label="Email"
                    >
                      <Input
                        defaultValue={hostel.contact?.email}
                        label={null}
                        name="email"
                        type="email"
                      />
                    </SettingsRow>
                  </FieldGroup>
                </SectionBody>

                <div className="sticky bottom-0 flex items-center justify-between gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 backdrop-blur">
                  <p className="text-xs font-medium text-muted-foreground">
                    One save covers every section.
                  </p>
                  <Button
                    className="h-10 bg-role-admin text-sm font-semibold text-white hover:bg-role-admin/85"
                    loading={saving}
                    type="submit"
                  >
                    Save Profile
                  </Button>
                </div>
              </form>
            </div>

            <div className={activeSection === "photos" ? "" : "hidden"}>
              <SectionBody active kyc="photos" section={sectionById.photos}>
                <p className="text-sm text-muted-foreground">
                  Exterior photos (max {PHOTO_LIMITS.EXTERIOR}) are shown first; interior
                  photos (max {PHOTO_LIMITS.INTERIOR}) fill the gallery. Room photos show
                  when a visitor opens that room type.
                </p>
                {(
                  [
                    ["EXTERIOR", "Exterior / main photos"],
                    ["INTERIOR", "Interior photos"],
                  ] as const
                ).map(([kind, title]) => {
                  const pending = pendingByKind[kind] ?? [];
                  // Previews count against the limit while they are in flight.
                  const used = photosByKind[kind].length + pending.length;

                  return (
                    <div
                      className="border-b border-border/60 py-3.5 last:border-b-0"
                      key={kind}
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-sm font-medium text-foreground">
                          {title}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            {used}/{PHOTO_LIMITS[kind]}
                          </span>
                        </h3>
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-role-admin px-3 py-1.5 text-xs font-semibold text-role-admin transition hover:bg-role-admin/10">
                          <ImagePlus className="size-4" />
                          {uploadingKind === kind ? "Uploading..." : "Add photos"}
                          <input
                            accept={acceptAttribute("image")}
                            className="hidden"
                            disabled={uploadingKind !== "" || used >= PHOTO_LIMITS[kind]}
                            multiple
                            onChange={(event) =>
                              void uploadPhotos(event, kind, PHOTO_LIMITS[kind] - used)
                            }
                            type="file"
                          />
                        </label>
                      </div>
                      {used === 0 ? (
                        <p className="text-sm text-muted-foreground">No photos yet.</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                          {photosByKind[kind].map((photo, photoIndex) => {
                            const deleting =
                              photo.id != null && deletingIds.includes(photo.id);

                            return (
                              <div className="group relative" key={photo.id ?? photo.url}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  alt={photo.alt || "Hostel photo"}
                                  className={
                                    deleting
                                      ? "h-28 w-full rounded-lg border border-border object-cover blur-[2px] brightness-90 transition"
                                      : "h-28 w-full cursor-zoom-in rounded-lg border border-border object-cover transition"
                                  }
                                  onClick={() =>
                                    deleting
                                      ? undefined
                                      : openViewer(
                                          photosByKind[kind].map((item) => ({
                                            src: item.url ?? "",
                                            title,
                                          })),
                                          photoIndex,
                                        )
                                  }
                                  src={photo.url}
                                />
                                {deleting ? (
                                  <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/25">
                                    <Loader2 className="size-6 animate-spin text-white" />
                                  </div>
                                ) : (
                                  <Button
                                    className="absolute right-1.5 top-1.5 size-7"
                                    onClick={() => void deletePhoto(photo.id)}
                                    size="icon"
                                    type="button"
                                    variant="destructive"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                )}
                              </div>
                            );
                          })}
                          {pending.map((item) => (
                            <div className="relative" key={item.id}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                alt=""
                                className={
                                  item.uploaded
                                    ? "h-28 w-full rounded-lg border border-border object-cover transition"
                                    : "h-28 w-full rounded-lg border border-border object-cover blur-[2px] brightness-90 transition"
                                }
                                src={item.previewUrl}
                              />
                              {item.uploaded ? null : (
                                <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/25">
                                  <Loader2 className="size-6 animate-spin text-white" />
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                <RoomPhotosSection />
              </SectionBody>
            </div>

            <div className={activeSection === "link" ? "" : "hidden"}>
              <SectionBody active section={sectionById.link}>
                {activeSection === "link" ? <BacklinkPanel /> : null}
              </SectionBody>
            </div>

            <div className={activeSection === "requests" ? "" : "hidden"}>
              <SectionBody active section={sectionById.requests}>
                <p className="text-sm text-muted-foreground">
                  Extra hostel-name changes, owner-name changes and account-email changes
                  are verified by the platform team. Send a request and you&apos;ll
                  receive an acknowledgement email once it&apos;s applied.
                </p>
                <form onSubmit={sendChangeRequest}>
                  <SettingsRow label="What do you want to change?">
                    <Select label="" name="changeType" required>
                      <option value="HOSTEL_NAME">Hostel name</option>
                      <option value="OWNER_NAME">Owner name</option>
                      <option value="OWNER_EMAIL">Owner account email</option>
                    </Select>
                  </SettingsRow>
                  <SettingsRow
                    description="What it should be changed to."
                    label="New value"
                  >
                    <Input label={null} name="requestedValue" required />
                  </SettingsRow>
                  <SettingsBlock
                    description="Helps the platform team verify the request faster."
                    label="Reason (optional)"
                  >
                    <TextArea label="" name="reason" />
                  </SettingsBlock>
                  <div className="pt-4">
                    <Button
                      className="h-11 bg-role-admin text-sm font-semibold text-white hover:bg-role-admin/85"
                      loading={sendingRequest}
                      type="submit"
                    >
                      Send Request
                    </Button>
                  </div>
                </form>
              </SectionBody>
            </div>
        </SectionPanes>
      </div>
    );
  },
);

/** Where each profile check is fixed: a section of this page, or another screen. */
const FIX: Record<ProfileCheck, SectionId | `/${string}`> = {
  address: "location",
  description: "identity",
  facilities: "identity",
  food: "/hostel-admin/food",
  gate: "location",
  phone: "contact",
  photos: "photos",
  roomPhoto: "photos",
  rooms: "/hostel-admin/fee-schedule",
  rules: "identity",
};

/**
 * How complete the public listing is (`profileScore`, the checks the directory
 * ranks by), each missing item one click from where it is fixed. Gone once done.
 */
function ProfileChecklist({ hostel, onSection }: { hostel: Hostel; onSection: (id: SectionId) => void }) {
  const { missing, score } = profileScore(hostel);
  if (!missing.length) return null;

  return (
    <section aria-label="Listing completeness" className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{`Listing ${score}% complete`}</h2>
        <span className="sr-only">A fuller listing shows higher in search.</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${score}%` }} />
      </div>
      <ul className="mt-3 flex flex-wrap gap-2">
        {missing.map((item) => {
          const go = FIX[item.key];
          const className = "rounded-full border border-border px-3 py-1 text-xs hover:bg-muted";

          return (
            <li key={item.key}>
              {go.startsWith("/") ? (
                <Link className={className} href={go}>
                  {item.label}
                </Link>
              ) : (
                <button className={className} onClick={() => onSection(go as SectionId)} type="button">
                  {item.label}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
