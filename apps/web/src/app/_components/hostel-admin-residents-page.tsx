"use client";

import { MediaButton } from "@/components/media-lightbox";
import { apiUrl } from "@/lib/api-url";
import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";

import { movesInLater } from "@/lib/format-month";

import {
  FileSpreadsheet,
  FileText,
  Loader2,
  LogOut,
  MoreHorizontal,
  Plus,
  QrCode,
  ScanLine,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from "@/components/icons";
import Link from "next/link";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  currency,
  EmptyState,
  Input as FormInput,
  LoadingRows,
  Select as FormSelect,
} from "@/app/_components/shared-ui";
import { ResidentRoomDialog } from "@/app/_components/resident-room-dialog";
import { suggestEmail } from "@hostel/constants/email-typos";
import { Glyph } from "@/components/glyph";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/app/_components/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FilterButton, FilterChoice } from "@/components/filter-panel";
import {
  useAvailableRoomTypes,
  useResidentContacts,
  useResidents,
} from "@/hooks/use-hostel-admin";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { browserApi } from "@/lib/browser-api";
import { ExportMenu } from "@/components/export-menu";
import type { ResidentDetails } from "@/lib/residents/resident-details.validation";
import { downloadTable, type TableFormat } from "@/lib/downloads/downloader";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { toast } from "@/stores/toast-store";
import { isSignatureComplete, SIGNATURE_HEIGHT, SIGNATURE_WIDTH } from "@/lib/signature";
import { SignaturePad } from "@/components/signature-pad";
import { ApplicantDocumentFields, ApplicantPhotoField, useApplicantUploads } from "./applicant-uploads";
import { cn } from "@/lib/utils";

import {
  DemoDataBadge,
  field,
  optionalField,
  type Resident,
} from "./hostel-admin-shared";
import {
  type RegisteredInvoice,
  type RegistrationOutcome,
  ResidentRegisteredSummary,
} from "./resident-registered-summary";
import { ResidentDaysAway } from "./money-rules-panel";
import { CHARGE_KEYS, ResidentCharges } from "./resident-charges-field";
import { ResidentMoveOutDialog } from "./resident-move-out-dialog";
import { JoinLinkButton, JoinRequestsButton, JoinRequestsPanel } from "./resident-join-panel";
import {
  ADMISSION_FORMS_URL,
  AdmissionFormsPanel,
  detailsContacts,
  FormQrDialog,
  type AdmissionForm,
} from "./admission-forms-panel";
import {
  DataTable,
  EmptyInline,
  InitialsAvatar,
  ListPager,
  PortalPageHeader,
  RoleButton,
  SearchField,
  SectionCard,
  SoftBadge,
  statusToneFromLabel,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./portal-dashboard-ui";

/**
 * The card photo the lookup found, ready for `/hostel-admin/resident-scan/photo`.
 *
 * Null when the holder never uploaded one, which is still most people. The
 * route streams the bytes from the private bucket under the same
 * `registerResidents` grant that loaded the profile, so an `<img src>` on it
 * authenticates on the session cookie like every other call from this page —
 * and `v=` keeps a replaced portrait from being served out of the disk cache.
 */
type PrefillPhoto = { residentId: string; updatedAt: string | null };

/**
 * Where the looked-up person already lives, if anywhere — this hostel or
 * another. The server refuses the registration either way; this is what lets
 * the form say so before anyone fills it in.
 */
type PrefillOccupancy = {
  hostelName: string;
  residentId: string | null;
  sameHostel: boolean;
};

/** Shape returned by /api/v1/hostel-admin/resident-lookup. */
type ResidentPrefill = {
  details: {
    age: number | null;
    alternatePhone: string | null;
    backupEmail: string | null;
    bloodGroup: string;
    budgetRange: string | null;
    city: string | null;
    courseOrDesignation: string | null;
    dateOfBirth: string | null;
    dietaryPreference: string;
    gender: string;
    governmentIdNumber: string | null;
    governmentIdType: string | null;
    institution: string | null;
    interests: string[];
    medicalNotes: string | null;
    permanentAddress: string | null;
    province: string | null;
  };
  emergencyContact: {
    isPrimary: boolean;
    name: string;
    phone: string;
    relation: string;
  };
  guardians: {
    email?: string;
    firstName: string;
    isPrimary: boolean;
    lastName: string;
    phone: string;
    relation: string;
  }[];
  resident: {
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    residentType: string;
  };
};

type ResidentStatus = "ACTIVE" | "MOVED_OUT" | "PENDING" | "SUSPENDED";

/**
 * Statuses the row menu can switch a resident to, in the order they read.
 * Moving out is not one of them — it settles the deposit too, so it has its own
 * "Move out" item and dialog.
 */
const STATUS_ACTIONS: { label: string; status: ResidentStatus }[] = [
  { label: "Mark as active", status: "ACTIVE" },
  { label: "Mark as pending", status: "PENDING" },
  { label: "Suspend", status: "SUSPENDED" },
];

/**
 * Registered, not living here yet. `PENDING` is that; so is an `ACTIVE` row whose
 * day is still ahead, which is how a future check-in used to be saved.
 */
const toCheckIn = (resident: Resident) =>
  resident.status === "PENDING" || (resident.status === "ACTIVE" && movesInLater(resident.moveInDate));

/** The list a resident is in, which is also what their badge says. */
const listOf = (resident: Resident) => (toCheckIn(resident) ? "PENDING" : resident.status);

function ResidentStatusBadge({ resident }: { resident: Resident }) {
  return toCheckIn(resident) ? (
    <SoftBadge tone="amber">TO CHECK IN</SoftBadge>
  ) : (
    <SoftBadge tone={statusToneFromLabel(resident.status)}>{resident.status.replaceAll("_", " ")}</SoftBadge>
  );
}

function humanizeValue(value: string) {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Read-only view of everything the resident shared that the registration form
 * itself has no field for — blood group, ID, allergies. The warden sees it here
 * and it is carried into the resident's guardian / emergency records on save.
 */
function ImportedProfileSummary({
  photo,
  prefill,
}: {
  photo: PrefillPhoto | null;
  prefill: ResidentPrefill;
}) {
  const { details } = prefill;
  const facts: [string, string][] = [
    ["Gender", humanizeValue(details.gender)],
    ["Age", details.age ? `${details.age} years` : "—"],
    ["Blood group", details.bloodGroup === "UNKNOWN" ? "—" : details.bloodGroup],
    ["Food", humanizeValue(details.dietaryPreference)],
    [
      details.governmentIdType
        ? humanizeValue(details.governmentIdType)
        : "Government ID",
      details.governmentIdNumber ?? "—",
    ],
    ["Institution", details.institution ?? "—"],
    ["Course / role", details.courseOrDesignation ?? "—"],
    [
      "Home",
      [details.permanentAddress, details.city, details.province]
        .filter(Boolean)
        .join(", ") || "—",
    ],
  ];

  const people: { name: string; phone: string; role: string }[] = [
    ...prefill.guardians.map((guardian) => ({
      name: `${guardian.firstName} ${guardian.lastName}`.trim(),
      phone: guardian.phone,
      role: `${guardian.isPrimary ? "Guardian" : "Second guardian"} · ${guardian.relation}`,
    })),
    {
      name: prefill.emergencyContact.name,
      phone: prefill.emergencyContact.phone,
      role: `Emergency · ${prefill.emergencyContact.relation}`,
    },
  ];

  return (
    <div className="overflow-hidden rounded-xl border border-role-admin/25 bg-role-admin-soft/15">
      <p className="flex items-center gap-2 border-b border-role-admin/20 bg-role-admin-soft/40 px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-role-admin">
        <ShieldCheck className="size-3.5" />
        Shared by the resident
      </p>

      <div className="space-y-4 p-4">
        {/* Stacked label-over-value reads far better than a wall of
            left/right rows once there are eight of them. */}
        <div className="flex flex-col gap-4 sm:flex-row">
          {photo ? (
            /*
             * Their face, beside the facts they shared, because this block is
             * where the person at the desk is checked against the profile that
             * is about to become a tenancy. Plain <img>: next/image would want
             * this private, per-resident route in its loader config and would
             * cache a face at the edge.
             */
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt={`Photo on ${photo.residentId}'s ID card`}
              className="size-28 shrink-0 rounded-xl border border-role-admin/25 bg-background object-cover"
              src={apiUrl(`/api/v1/hostel-admin/resident-scan/photo?residentId=${encodeURIComponent(
                photo.residentId,
              )}&v=${encodeURIComponent(photo.updatedAt ?? "1")}`)}
            />
          ) : null}

          <dl className="grid flex-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {label}
                </dt>
                <dd className="mt-0.5 break-words text-sm font-medium text-foreground">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="grid gap-2 border-t border-role-admin/15 pt-4 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((person) => (
            <div
              className="rounded-lg border border-border bg-background/70 px-3 py-2"
              key={`${person.role}-${person.phone}`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {person.role}
              </p>
              <p className="text-sm font-medium text-foreground">{person.name}</p>
              <p className="text-xs text-muted-foreground">{person.phone}</p>
            </div>
          ))}
        </div>

        {details.medicalNotes ? (
          <p className="rounded-lg border border-amber-300/50 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/25 dark:text-amber-200">
            <span className="font-bold">Medical notes: </span>
            {details.medicalNotes}
          </p>
        ) : null}

        <p className="text-[11px] text-muted-foreground">
          Guardian and emergency contact records are created automatically when you save
          this resident.
        </p>
      </div>
    </div>
  );
}

/** One titled block of the registration form. */
function FormSection({
  children,
  description,
  title,
}: {
  children: ReactNode;
  description: string;
  title: string;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h4 className="text-sm font-bold text-foreground">{title}</h4>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

/** Mounts on open, unmounts after the close has eased out; `shown` flips a frame later so the open animates. */
function useEaseMount(open: boolean, ms = 300) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [open, ms]);

  return { mounted, shown };
}

/** Height and fade ease together (0fr → 1fr), in place; the parent's space-y-6 gap rides inside as pb-6. */
function EaseBox({ children, open }: { children: ReactNode; open: boolean }) {
  return (
    <div
      className={cn(
        "!m-0 grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
      inert={!open}
    >
      <div className="-m-1 min-h-0 overflow-hidden p-1">
        <div className="pb-6">{children}</div>
      </div>
    </div>
  );
}

const GENDER_OPTIONS = [
  ["MALE", "Male"],
  ["FEMALE", "Female"],
  ["OTHER", "Other"],
] as const;
const FOOD_OPTIONS = [
  ["VEG", "Vegetarian"],
  ["EGGETARIAN", "Only egg"],
  ["NON_VEG", "Non-veg"],
] as const;
const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
const FAMILY = [
  ["father", "Father", "Father's name"],
  ["mother", "Mother", "Mother's name"],
  ["spouse", "Spouse", "Spouse name"],
] as const;

/** The paper admission form's questions, as the app asks them on its no-card path. Names are `d.<key>`. */
function AdmissionFields() {
  return (
    <>
      <FormSection description="Everything the paper form asks. Their ID card is made from it, so it needs the starred ones." title="Personal">
        <FormInput label="Date of birth" name="d.dateOfBirth" required type="date" />
        <FormSelect defaultValue="" label="Gender" name="d.gender" required>
          <option value="">Select</option>
          {GENDER_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </FormSelect>
        <FormSelect defaultValue="" label="Blood group" name="d.bloodGroup">
          <option value="">Select</option>
          {BLOOD_GROUPS.map((group) => (
            <option key={group} value={group}>{group}</option>
          ))}
        </FormSelect>
        <FormSelect defaultValue="" label="Food" name="d.food">
          <option value="">Select</option>
          {FOOD_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </FormSelect>
      </FormSection>

      <FormSection description="Where they are from." title="Address">
        <FormInput label="District" name="d.district" />
        <FormInput label="Metro / Municipality / Rural" name="d.municipality" />
        <FormInput label="Ward no." name="d.wardNo" />
        <FormInput label="Street / Tole / Chowk" name="d.tole" />
      </FormSection>

      <FormSection description="From their Citizenship, NID, Birth Certificate, or ID Card." title="Identification ID">
        <FormInput label="ID (Citizenship, NID, Birth Certificate, or ID Card)" name="d.citizenshipNo" />
        <FormInput label="Date of issue" name="d.citizenshipIssuedOn" placeholder="2078-04-12" />
        <FormInput label="Place of issue" name="d.citizenshipIssuedAt" />
      </FormSection>

      <FormSection description="School or college, and how long they will stay." title="Study">
        <FormInput label="Name of the educational institute" name="d.institution" />
        <FormInput label="Level of study" name="d.levelOfStudy" placeholder="Bachelor" />
        <FormInput label="Class time" name="d.classTime" placeholder="6 – 11 AM" />
        <FormInput label="How long in the hostel" name="d.stayDuration" placeholder="1 year" />
      </FormSection>

      <FormSection description="At least one name with a contact no. — it is the guardian on their ID card." title="Family">
        {FAMILY.map(([key, , label]) => (
          <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3 lg:col-span-3" key={key}>
            <FormInput label={label} name={`d.${key}Name`} />
            <FormInput label="Contact no." name={`d.${key}Phone`} />
            <FormInput label="Occupation" name={`d.${key}Occupation`} />
          </div>
        ))}
      </FormSection>

      <FormSection description="Someone near the hostel they can be reached through." title="Local guardian">
        <FormInput label="Name" name="d.localName" />
        <FormInput label="Relation" name="d.localRelation" placeholder="Uncle" />
        <FormInput label="Contact no." name="d.localPhone" />
        <FormInput label="Occupation" name="d.localOccupation" />
        <FormInput label="Address" name="d.localAddress" />
      </FormSection>

      <FormSection description="Anything the hostel should know." title="Health">
        <FormInput label="Any disease? (if any)" name="d.medicalNotes" placeholder="Optional" />
      </FormSection>
    </>
  );
}

/** The form's answers as the server's `details`; blank boxes are left out. */
function detailsFromForm(form: FormData): ResidentDetails | undefined {
  const v = (key: string) => optionalField(form, `d.${key}`);
  const family = FAMILY.filter(([key]) => (v(`${key}Name`) ?? "").length >= 2).map(([key, relation]) => ({
    name: v(`${key}Name`)!,
    occupation: v(`${key}Occupation`),
    phone: v(`${key}Phone`),
    relation,
  }));
  const local = v("localName");
  const details: ResidentDetails = {
    // Selects with fixed options; the server's schema still checks each value.
    bloodGroup: v("bloodGroup") as ResidentDetails["bloodGroup"],
    citizenshipIssuedAt: v("citizenshipIssuedAt"),
    citizenshipIssuedOn: v("citizenshipIssuedOn"),
    citizenshipNo: v("citizenshipNo"),
    classTime: v("classTime"),
    dateOfBirth: v("dateOfBirth"),
    district: v("district"),
    family,
    food: v("food") as ResidentDetails["food"],
    gender: v("gender") as ResidentDetails["gender"],
    institution: v("institution"),
    levelOfStudy: v("levelOfStudy"),
    localGuardian:
      local && local.length >= 2
        ? {
            address: v("localAddress"),
            name: local,
            occupation: v("localOccupation"),
            phone: v("localPhone"),
            relation: (v("localRelation") ?? "").length >= 2 ? v("localRelation")! : "Local guardian",
          }
        : undefined,
    medicalNotes: v("medicalNotes"),
    municipality: v("municipality"),
    signature: v("signature"),
    stayDuration: v("stayDuration"),
    tole: v("tole"),
    wardNo: v("wardNo"),
  };

  return Object.values(details).some((value) => (Array.isArray(value) ? value.length : value !== undefined)) ? details : undefined;
}

const DESK_DOCUMENT_LABELS = {
  APPLICANT_ID: "Their ID (Citizenship, NID, Birth Certificate, or ID Card)",
  GUARDIAN_ID: "Guardian's ID (Citizenship, NID, Birth Certificate, or ID Card)",
};

/**
 * The no-card path makes their login and ID card from this form
 * (`card-from-form.ts`), and a card needs a face, a signature and their ID — so
 * the desk takes all three here. They reach the submit handler as hidden fields.
 */
function DeskCardFields() {
  const uploads = useApplicantUploads((message) => toast.error({ title: message }));
  const formLink = usePortalResource<{ guardianDocRequired?: boolean }>(
    "/api/v1/hostel-admin/residents/admission-form-link",
  );
  const guardianRequired = Boolean(formLink.data?.guardianDocRequired);
  const [signature, setSignature] = useState("");
  const wide = "space-y-3 sm:col-span-2 lg:col-span-3 max-w-xl";

  return (
    <>
      <FormSection description="Face clear and well lit — it goes on their ID card." title="Photo *">
        <div className={wide}>
          <ApplicantPhotoField hint="Take it now or upload one." title="Take their photo" uploads={uploads} />
        </div>
      </FormSection>
      <FormSection description="Kept on their record; only staff can open them." title="Documents">
        <div className={wide}>
          <ApplicantDocumentFields guardianRequired={guardianRequired} labels={DESK_DOCUMENT_LABELS} uploads={uploads} />
        </div>
      </FormSection>
      <FormSection description="Their own signature — it goes on the back of their ID card." title="Signature *">
        <div className={wide}>
          <SignaturePad onChange={setSignature} value={signature} />
        </div>
      </FormSection>
      <input name="d.signature" type="hidden" value={signature} />
      <input name="deskFiles" type="hidden" value={JSON.stringify(uploads.payload())} />
      <input name="deskFilesProblem" type="hidden" value={uploads.problem(guardianRequired, false) ?? ""} />
    </>
  );
}

/** What the ID card made from the desk's form still lacks (the server's `cardGap`, plus the photo). */
function deskCardProblem(form: FormData): string | null {
  const v = (key: string) => optionalField(form, key) ?? "";

  if (!FAMILY.some(([key]) => v(`d.${key}Name`).length >= 2 && v(`d.${key}Phone`).replace(/\D/g, "").length >= 7)) {
    return "Write a parent's name and contact no. — it is the guardian on their ID card.";
  }
  if (!isSignatureComplete(v("d.signature"))) return "Have them sign — the signature goes on their ID card.";

  return v("deskFilesProblem") || null;
}

/**
 * One labelled block of the resident panel. The panel scrolls as a single
 * column rather than hiding two thirds of a resident behind tabs.
 */
function PanelSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="space-y-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-extrabold uppercase tracking-wide text-role-admin">
        {title}
      </h3>
      {children}
    </section>
  );
}

type ResidentDossier = {
  resident: {
    details?: { signature?: string } | null;
    documents?: { assetId: string; id: string; label: string }[];
    photo?: string | null;
  };
};

/** One file on the resident; a PDF has no thumbnail, so it falls back to an icon. */
function FileTile({ href, label, src }: { href: string; label: string; src: string }) {
  const [broken, setBroken] = useState(false);
  const tileClass =
    "group block w-full overflow-hidden rounded-xl border border-border bg-background text-left transition hover:border-primary/50";
  const content = (
    <>
      <div className="flex aspect-[4/3] items-center justify-center bg-muted">
        {broken ? (
          <FileText className="size-8 text-muted-foreground" />
        ) : (
          // Private, served by the authenticated file route; the optimizer has no cookies.
          // eslint-disable-next-line @next/next/no-img-element
          <img alt={label} className="size-full object-cover" onError={() => setBroken(true)} src={src} />
        )}
      </div>
      <p className="truncate px-2.5 py-2 text-xs font-semibold text-foreground">{label}</p>
    </>
  );

  // An image opens in the viewer from where it was clicked; a file with no picture (a PDF) still opens in a tab.
  return broken ? (
    <a className={tileClass} href={href} rel="noreferrer" target="_blank">
      {content}
    </a>
  ) : (
    <MediaButton className={tileClass} item={{ kind: "image", src: href, title: label }} label={`Open ${label}`}>
      {content}
    </MediaButton>
  );
}

/**
 * What they handed in: the photo (their ID card's, or the admission form's),
 * the citizenship / ID scans from the form, and the signature they drew.
 */
function ResidentDocuments({ resident }: { resident: Resident }) {
  const dossier = usePortalResource<ResidentDossier>(`/api/v1/hostel-admin/residents/${resident.id}`);
  const data = dossier.data?.resident;
  // The card made from the form wears the form's photo, so show one, not both.
  const cardPhoto = resident.account?.image?.startsWith("/api/v1/users/") ? resident.account.image : null;
  const photo = data?.photo ?? cardPhoto;
  const signature = data?.details?.signature;

  if (dossier.state === "loading") return <LoadingRows />;
  if (dossier.state === "error") return <EmptyInline label="Documents could not be loaded." />;
  if (!photo && !signature && !data?.documents?.length) {
    return <EmptyInline label="No photo or documents on file yet." />;
  }

  return (
    <div className="grid grid-cols-2 gap-2.5">
      {photo ? <FileTile href={apiUrl(photo)} label="Photo" src={apiUrl(photo)} /> : null}
      {data?.documents?.map((document) => (
        <FileTile
          href={apiUrl(`/api/v1/files/${document.assetId}/url`)}
          key={document.id}
          label={document.label}
          src={apiUrl(`/api/v1/files/${document.assetId}/url?variant=THUMBNAIL`)}
        />
      ))}
      {signature ? (
        <div className="overflow-hidden rounded-xl border border-border bg-background">
          <div className="flex aspect-[4/3] items-center justify-center bg-white p-2 text-neutral-900">
            <svg aria-label="Signature" className="w-full" role="img" viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}>
              <path d={signature} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={6} />
            </svg>
          </div>
          <p className="truncate px-2.5 py-2 text-xs font-semibold text-foreground">Signature</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Read-only card for a guardian / emergency contact. The hostel never edits
 * these — they belong to the resident's own profile, so the panel only mirrors
 * what the resident entered.
 */
function ContactCard({ rows, title }: { rows: [string, string][]; title: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted/15 p-3">
      <p className="mb-2 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
        {title}
      </p>
      <dl className="space-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div className="flex justify-between gap-3" key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}


/** "Ground floor", "1st floor", "Basement". */
function floorName(floor: number) {
  if (floor === 0) return "Ground floor";
  if (floor < 0) return floor === -1 ? "Basement" : `Basement ${-floor}`;
  const tens = floor % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[floor % 10] ?? "th";
  return `${floor}${suffix} floor`;
}

export const HostelAdminResidentsPage = memo(function HostelAdminResidentsPage() {
  const residentsQuery = useResidents();
  const roomTypesQuery = useAvailableRoomTypes();
  const residents = useMemo(
    () => residentsQuery.data?.residents ?? [],
    [residentsQuery.data],
  );
  const roomTypeOptions = useMemo(
    () => roomTypesQuery.data?.roomTypes ?? [],
    [roomTypesQuery.data],
  );
  const isPending =
    residentsQuery.state === "loading" || roomTypesQuery.state === "loading";
  const isError = residentsQuery.state === "error" || roomTypesQuery.state === "error";

  const [selectedResidentId, setSelectedResidentId] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [message, setMessage] = useState("");
  /*
   * What the last registration actually produced — reference codes, the amount
   * due and how this hostel takes it. Held rather than folded into `message`
   * because the resident is standing at the desk and has to read a code off the
   * screen; a sentence that scrolls away with the next toast cannot do that.
   */
  const [registered, setRegistered] = useState<RegistrationOutcome | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ACTIVE");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [showAddForm, setShowAddForm] = useState(false);
  const addForm = useEaseMount(showAddForm);
  const [lookupId, setLookupId] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [prefill, setPrefill] = useState<ResidentPrefill | null>(null);
  const [prefillPhoto, setPrefillPhoto] = useState<PrefillPhoto | null>(null);
  const [prefillOccupancy, setPrefillOccupancy] = useState<PrefillOccupancy | null>(null);
  /** The confirmed booking this card holds here — registering them closes it (docs/BOOKINGS.md item 8). */
  const [cardBooking, setCardBooking] = useState<{
    code: string;
    guestName: string;
    holdEndsAt: string | null;
    roomType: string;
  } | null>(null);
  /** The Form QR submission this registration answers, when it came from one. */
  const [fromForm, setFromForm] = useState<AdmissionForm | null>(null);
  const [formQrOpen, setFormQrOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const invalidate = useInvalidateResources();
  /** "identify" asks for the resident ID first; "form" is the actual registration. */
  const [addStep, setAddStep] = useState<"identify" | "form">("identify");
  /** Room type drives the charges and the room list, so it is controlled. */
  const [roomType, setRoomType] = useState("");
  /** Floors and numbered rooms, when the hostel keeps them (§3). */
  const roomLayout = usePortalResource<{
    rooms: { beds: number; floor: number; free: number; id: string; number: string; roomType: string }[];
    tracking: boolean;
    unassigned: { id: string }[];
  }>("/api/v1/hostel-admin/rooms");
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomDialog, setRoomDialog] = useState(false);
  /** Puts a resident in a numbered room — residents from before Floor & room was on (§3). */
  const placeResident = useCallback(
    async (residentId: string, roomId: string) => {
      setRoomBusy(true);
      try {
        await browserApi(`/api/v1/hostel-admin/residents/${residentId}/room`, {
          body: JSON.stringify({ roomId }),
          method: "PUT",
        });
        await Promise.all([roomLayout.refreshAsync(), residentsQuery.refreshAsync()]);
        setRoomDialog(false);
      } catch (error) {
        toast.error({ title: error instanceof Error ? error.message : "Could not change the room." });
      } finally {
        setRoomBusy(false);
      }
    },
    [residentsQuery, roomLayout],
  );
  const numberedRooms = useMemo(
    () =>
      roomLayout.data?.tracking
        ? roomLayout.data.rooms
            .filter((room) => room.roomType === roomType)
            .sort((left, right) => left.floor - right.floor || left.number.localeCompare(right.number))
        : [],
    [roomLayout.data, roomType],
  );
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [moveOutResident, setMoveOutResident] = useState<Resident | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const workspaceHref = useWorkspaceHref();
  const [saveBusy, setSaveBusy] = useState(false);

  const selectedResident =
    residents.find((resident) => resident.id === selectedResidentId) ?? residents[0];
  const activeResidentId = selectedResident?.id ?? "";

  const contactsQuery = useResidentContacts(activeResidentId);
  // Registering from a resident ID already wrote these, so the tabs show the
  // resident's own records rather than asking the hostel to retype them.
  const guardians = useMemo(
    () => contactsQuery.data?.guardians ?? [],
    [contactsQuery.data],
  );
  const emergencyContacts = useMemo(
    () => contactsQuery.data?.emergencyContacts ?? [],
    [contactsQuery.data],
  );

  const [exporting, setExporting] = useState(false);

  /** Every resident, not the page on screen — the list is paginated server-side. */
  async function exportResidents(format: TableFormat) {
    setExporting(true);

    try {
      const all: Resident[] = [];

      // ponytail: 100 × 50 pages = 5,000 residents; far past any one hostel.
      for (let page = 1; page <= 50; page += 1) {
        const { residents } = await browserApi<{ residents: Resident[] }>(
          `${hostelAdminEndpoints.residents}?page=${page}&pageSize=100`,
        );

        all.push(...residents);

        if (residents.length < 100) break;
      }

      await downloadTable(
        format,
        "residents",
        [
          { key: "name", label: "Name" },
          { key: "phone", label: "Phone" },
          { key: "email", label: "Email" },
          { key: "roomType", label: "Room type" },
          { key: "residentType", label: "Type" },
          { key: "status", label: "Status" },
          { key: "moveInDate", label: "Check-in" },
          { key: "monthlyFee", label: "Monthly fee" },
          { key: "depositAmount", label: "Deposit" },
        ],
        all.map((resident) => ({
          ...resident,
          moveInDate: resident.moveInDate?.slice(0, 10) ?? "",
          name: resident.fullName ?? `${resident.firstName} ${resident.lastName}`.trim(),
        })),
      );
    } catch {
      toast.error({ title: "Could not export residents." });
    } finally {
      setExporting(false);
    }
  }

  const filteredResidents = useMemo(() => {
    const query = search.trim().toLowerCase();
    return residents.filter((resident) => {
      if (statusFilter !== "ALL" && listOf(resident) !== statusFilter) {
        return false;
      }
      if (typeFilter !== "ALL" && (resident.residentType ?? "STUDENT") !== typeFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        resident.firstName,
        resident.lastName,
        resident.phone,
        resident.email,
        resident.roomType,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [residents, search, statusFilter, typeFilter]);

  const handleResidentLookup = useCallback(async () => {
    const query = lookupId.trim();

    if (!query) {
      return;
    }

    setLookupBusy(true);
    setLookupError("");

    try {
      const result = await browserApi<{
        occupancy?: PrefillOccupancy | null;
        photo: { hasPhoto: boolean; updatedAt: string | null };
        prefill: ResidentPrefill;
        residentId: string;
      }>(`/api/v1/hostel-admin/resident-lookup?residentId=${encodeURIComponent(query)}`);

      setPrefill(result.prefill);
      setPrefillOccupancy(result.occupancy ?? null);
      // Beside the lookup, not inside it: a booking check that fails must never stop a registration.
      browserApi<{ booking: typeof cardBooking }>(
        `/api/v1/hostel-admin/bookings/card?card=${encodeURIComponent(query)}`,
      )
        .then((data) => setCardBooking(data.booking))
        .catch(() => setCardBooking(null));
      setPrefillPhoto(
        result.photo.hasPhoto
          ? { residentId: result.residentId, updatedAt: result.photo.updatedAt }
          : null,
      );
      setShowAddForm(true);
      setAddStep("form");
      setMessage("");
    } catch (error) {
      setPrefill(null);
      setPrefillPhoto(null);
      setPrefillOccupancy(null);
      setLookupError(
        error instanceof Error ? error.message : "Could not load that resident ID.",
      );
    } finally {
      setLookupBusy(false);
    }
  }, [lookupId]);

  const clearPrefill = useCallback(() => {
    setFromForm(null);
    setPrefill(null);
    setPrefillPhoto(null);
    setPrefillOccupancy(null);
    setCardBooking(null);
    setLookupId("");
    setLookupError("");
  }, []);

  /** A Form QR row's Register: their own answers fill the form; staff pick the bed. */
  const registerFromForm = useCallback(
    (form: AdmissionForm) => {
      clearPrefill();
      setFromForm(form);
      setShowAddForm(true);
      setAddStep("form");
      window.scrollTo({ behavior: "smooth", top: 0 });
    },
    [clearPrefill],
  );

  /** The Charges block below re-quotes from this room type's rate card. */
  const handleRoomTypeChange = setRoomType;

  const handleDeleteResident = useCallback(
    async (resident: Resident) => {
      const fullName = `${resident.firstName} ${resident.lastName}`.trim();

      const confirmed = await confirm({
        actionLabel: "Remove resident",
        description: `${fullName}'s bed is freed and they disappear from every list in this hostel.`,
        pin: true,
        title: "Remove this resident?",
        tone: "destructive",
      });

      if (!confirmed) {
        return;
      }

      setDeleteBusy(true);

      try {
        await browserApi(`/api/v1/hostel-admin/residents/${resident.id}`, {
          method: "DELETE",
        });
        setSelectedResidentId("");
        setActivationCode("");
        setMessage(`${fullName} was removed from this hostel.`);
        // The freed bed changes vacancy, so the room-type dropdown refetches too.
        await Promise.all([residentsQuery.refreshAsync(), roomTypesQuery.refreshAsync()]);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not remove resident.");
      } finally {
        setDeleteBusy(false);
      }
    },
    [confirm, residentsQuery, roomTypesQuery],
  );

  // What a moved-out resident still owes, let go: it leaves every total.
  const handleWriteOff = useCallback(
    async (resident: Resident) => {
      const fullName = `${resident.firstName} ${resident.lastName}`.trim();
      const confirmed = await confirm({
        actionLabel: "Write off",
        description: `Everything ${fullName} still owes leaves the dashboard, Payments and every total. Their bills show it as written off.`,
        pin: true,
        title: "Write off what they owe?",
        tone: "destructive",
      });

      if (!confirmed) return;

      try {
        const result = await browserApi<{ writtenOff: number }>(
          `/api/v1/hostel-admin/residents/${resident.id}/write-off`,
          { body: JSON.stringify({}), method: "POST" },
        );
        setMessage(
          result.writtenOff > 0
            ? `Rs ${result.writtenOff.toLocaleString("en-IN")} written off for ${fullName}.`
            : `${fullName} owed nothing.`,
        );
        await residentsQuery.refreshAsync();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not write off.");
      }
    },
    [confirm, residentsQuery],
  );

  const handleStatusChange = useCallback(
    async (resident: Resident, status: ResidentStatus) => {
      const fullName = `${resident.firstName} ${resident.lastName}`.trim();

      try {
        const result = await browserApi<{
          accountLink: { linked: boolean; reason?: string };
        }>(`/api/v1/hostel-admin/residents/${resident.id}/status`, {
          body: JSON.stringify({ status }),
          method: "PATCH",
        });
        // Activating is also the moment their login becomes a resident login,
        // so say whether that worked rather than only echoing the status.
        const accountNote =
          status !== "ACTIVE"
            ? ""
            : result.accountLink.linked
              ? " They can sign in with their own email and land on their resident dashboard."
              : " Their account could not be linked — generate an activation code for them.";
        setMessage(
          `${fullName} is now ${status.replaceAll("_", " ").toLowerCase()}.${accountNote}`,
        );
        await Promise.all([residentsQuery.refreshAsync(), roomTypesQuery.refreshAsync()]);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not update status.");
      }
    },
    [residentsQuery, roomTypesQuery],
  );

  const handleCreateResident = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      // Typed by hand (no card, no Form QR): the admission-form answers on this screen.
      const manualDetails = prefill || fromForm ? undefined : detailsFromForm(form);
      const deskProblem = prefill || fromForm ? null : deskCardProblem(form);

      if (deskProblem) {
        toast.error({ title: deskProblem });
        return;
      }

      // The desk's photo and ID scans, claimed for this hostel by the intake.
      const deskFiles = prefill || fromForm ? {} : (JSON.parse(String(form.get("deskFiles") || "{}")) as object);

      setSaveBusy(true);

      try {
        const created = await browserApi<{
          /** Optional for the same reason `firstMonth` is — see below. */
          accountLink?: { linked: boolean; reason?: string };
          /**
           * Admission fee less any referral discount, plus the security deposit,
           * on one invoice under one reference code (`raiseAdmissionInvoice`).
           * `raised: false` is ordinary — a hostel that charges neither invoices
           * nothing at the door.
           */
          admission?:
            | { amount: number; raised: true; referenceCode: string }
            | { raised: false; reason: string };
          /**
           * How this hostel takes money, resolved server-side at the moment of
           * registration. Null when the lookup failed; empty `methods` when the
           * owner has not set a payment profile up at all, which the summary
           * says out loud rather than showing an empty list.
           */
          howToPay?: RegistrationOutcome["howToPay"];
          /**
           * The move-in month's rent, raised by the intake itself and pro-rated
           * from the move-in day. `raised: false` is ordinary — a `PENDING`
           * resident is not billable until somebody admits them, and a hostel
           * with no rate card cannot be billed at all.
           *
           * Optional because this page can be newer than the API answering it,
           * and a sentence about the invoice must not be able to report a
           * registration that succeeded as one that failed.
           */
          firstMonth?:
            | { amount: number; period: string; raised: true; referenceCode: string }
            | { period: string; raised: false; reason: string };
          referral: { code: string } | null;
          resident: { id: string };
        }>("/api/v1/hostel-admin/residents", {
          body: JSON.stringify({
            // Only the charges the desk changed, each with the one reason — an
            // untouched charge is left to the rate card (docs/FIELD_FIXES_2026_10.md §2).
            ...Object.fromEntries(
              CHARGE_KEYS.flatMap((key) => {
                const value = optionalField(form, `charge.${key}`);
                return value === undefined ? [] : [[key, Number(value)]];
              }),
            ),
            feeReason: optionalField(form, "feeReason"),
            billingCycle: optionalField(form, "billingCycle"),
            email: optionalField(form, "email"),
            firstName: field(form, "firstName"),
            lastName: field(form, "lastName"),
            moveInDate: field(form, "moveInDate"),
            phone: field(form, "phone"),
            referralCode: optionalField(form, "referralCode"),
            residentType: field(form, "residentType"),
            // The server decrements this room type's vacant-bed count.
            roomType: field(form, "roomType"),
            roomId: optionalField(form, "roomId"),
            // The ID this intake was loaded from, when it was loaded from one.
            // It is how the server knows which account to turn into a resident
            // login — the email on the form is their profile address, which is
            // not necessarily the one they sign in with.
            userResidentId: prefill ? lookupId.trim() : undefined,
            // The Form QR they filled: the server files their paper details and
            // marks the form added.
            admissionFormId: fromForm?.id,
            details: fromForm?.details ?? manualDetails,
            ...deskFiles,
          }),
          method: "POST",
        });

        // The whole point of scanning a resident ID: the guardian and emergency
        // records the hostel would otherwise re-type get written for them.
        let attachedContacts = 0;

        if (prefill) {
          const residentId = created.resident.id;
          const contactRequests = [
            ...prefill.guardians.map((guardian) =>
              browserApi(`/api/v1/hostel-admin/residents/${residentId}/guardians`, {
                body: JSON.stringify(guardian),
                method: "POST",
              }),
            ),
            browserApi(
              `/api/v1/hostel-admin/residents/${residentId}/emergency-contacts`,
              { body: JSON.stringify(prefill.emergencyContact), method: "POST" },
            ),
          ];

          const outcomes = await Promise.allSettled(contactRequests);
          attachedContacts = outcomes.filter(
            (outcome) => outcome.status === "fulfilled",
          ).length;
        }

        // Their family and local guardian from the form — what the app writes too.
        if (fromForm || manualDetails) {
          const residentId = created.resident.id;
          const { emergencyContact, guardians } = detailsContacts(fromForm?.details ?? manualDetails ?? null);
          const outcomes = await Promise.allSettled([
            ...guardians.map((guardian) =>
              browserApi(`/api/v1/hostel-admin/residents/${residentId}/guardians`, {
                body: JSON.stringify(guardian),
                method: "POST",
              }),
            ),
            ...(emergencyContact
              ? [
                  browserApi(`/api/v1/hostel-admin/residents/${residentId}/emergency-contacts`, {
                    body: JSON.stringify(emergencyContact),
                    method: "POST",
                  }),
                ]
              : []),
          ]);
          attachedContacts = outcomes.filter((outcome) => outcome.status === "fulfilled").length;
          invalidate(ADMISSION_FORMS_URL);
        }

        formElement.reset();
        setRoomType("");
        setShowAddForm(false);
        setAddStep("identify");
        // A later check-in day puts them in To check in, so that is the list to open.
        if (movesInLater(field(form, "moveInDate"))) setStatusFilter("PENDING");
        const referralNote = created.referral
          ? ` Credited to referral code ${created.referral.code}.`
          : "";
        setMessage(
          (prefill
            ? `Resident created from ID ${lookupId.trim().toUpperCase()} — ${attachedContacts} contact record(s) added automatically.`
            : fromForm
              ? `Resident created from their Form QR — ${attachedContacts} contact record(s) added automatically.`
              : "Resident created.") + referralNote,
        );

        /*
         * Everything the desk needs while the resident is still in front of it.
         *
         * The invoices are collected in the order they are owed rather than the
         * order the server happens to return them: joining first, because it is
         * the payment being asked for right now, then the move-in month's rent.
         * Only the ones actually raised appear — an invoice that was skipped is
         * explained in `rentNote`, and a card reading "not raised" is a card
         * somebody would try to read a reference code off.
         */
        const invoices: RegisteredInvoice[] = [];

        if (created.admission?.raised) {
          invoices.push({
            amount: created.admission.amount,
            period: null,
            referenceCode: created.admission.referenceCode,
            title: "Joining — admission & deposit",
          });
        }

        if (created.firstMonth?.raised) {
          invoices.push({
            amount: created.firstMonth.amount,
            period: created.firstMonth.period,
            referenceCode: created.firstMonth.referenceCode,
            title: "Rent —",
          });
        }

        setRegistered({
          accountLinked: Boolean(created.accountLink?.linked),
          accountLinkReason: created.accountLink?.reason,
          dueNow: invoices.reduce((total, invoice) => total + invoice.amount, 0),
          howToPay: created.howToPay ?? null,
          invoices,
          /*
           * The case an owner has to know about: a pending resident owes nothing
           * until somebody marks them as living here, so the missing rent line is
           * explained rather than left as an absence.
           */
          rentNote: movesInLater(field(form, "moveInDate"))
            ? `They are in To check in until ${formatHostelDate(field(form, "moveInDate"))}. Rent is billed that day.`
            : created.firstMonth && !created.firstMonth.raised
              ? "No rent is due yet — it is invoiced when they are marked as living here."
              : null,
          residentId: created.resident.id,
          residentName: `${field(form, "firstName")} ${field(form, "lastName")}`.trim(),
        });
        clearPrefill();
        // Vacancy just changed, so the room-type dropdown has to be refetched
        // alongside the resident list.
        await Promise.all([residentsQuery.refreshAsync(), roomTypesQuery.refreshAsync()]);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not create resident.");
      } finally {
        setSaveBusy(false);
      }
    },
    [clearPrefill, fromForm, invalidate, lookupId, prefill, residentsQuery, roomTypesQuery],
  );

  const handleGenerateActivation = useCallback(async (residentId: string) => {
    if (!residentId) {
      return;
    }

    // The code lands in the side panel, so make sure that panel is showing the
    // resident it belongs to — the row menu can target any row.
    setSelectedResidentId(residentId);

    try {
      const result = await browserApi<{
        activation: { code?: string };
        delivery: { sent: boolean; to?: string };
      }>(`/api/v1/hostel-admin/residents/${residentId}/activation-code`, {
        // Expiry is left to the platform's qrActivationExpiryDays setting.
        body: JSON.stringify({}),
        method: "POST",
      });

      setActivationCode(result.activation.code ?? "");
      setMessage(
        result.delivery.sent
          ? `Activation code generated and emailed to ${result.delivery.to}.`
          : "Activation code generated. No email was sent — share the code below with the resident.",
      );
    } catch (error) {
      setActivationCode("");
      setMessage(
        error instanceof Error ? error.message : "Could not generate activation code.",
      );
    }
  }, []);

  return (
    <div className="mx-auto max-w-[1448px] space-y-6">
      {confirmDialog}
      {roomDialog && selectedResident && roomLayout.data ? (
        <ResidentRoomDialog
          busy={roomBusy}
          onClose={() => setRoomDialog(false)}
          onMove={(roomId) => void placeResident(selectedResident.id, roomId)}
          resident={{
            name: `${selectedResident.firstName} ${selectedResident.lastName}`.trim(),
            roomId: selectedResident.roomId,
            roomType: selectedResident.roomType,
          }}
          rooms={roomLayout.data.rooms}
        />
      ) : null}
      <ResidentMoveOutDialog
        onClose={() => setMoveOutResident(null)}
        onMovedOut={(note) => {
          setMoveOutResident(null);
          setMessage(note);
          // The freed bed changes vacancy, so the room-type dropdown refetches too.
          void Promise.all([residentsQuery.refreshAsync(), roomTypesQuery.refreshAsync()]);
        }}
        resident={moveOutResident}
      />
      <ResidentRegisteredSummary
        onClose={() => setRegistered(null)}
        onGenerateActivation={(residentId) => {
          setRegistered(null);
          void handleGenerateActivation(residentId);
        }}
        outcome={registered}
      />
      <PortalPageHeader
        actions={
          <>
            <JoinLinkButton />
            <JoinRequestsButton onToggle={() => setJoinOpen((value) => !value)} open={joinOpen} />
            <ExportMenu
              disabled={exporting}
              label={exporting ? "Exporting…" : "Export"}
              onExport={({ format }) => void exportResidents(format)}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button aria-label="More resident actions" className="size-9 rounded-xl" size="icon" type="button" variant="outline">
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                  <Link href={workspaceHref("/hostel-admin/existing-residents")}>
                    <FileSpreadsheet className="size-4" />
                    Add existing residents
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setFormQrOpen(true)}>
                  <QrCode className="size-4" />
                  Form QR
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => handleGenerateActivation(activeResidentId)}>
                  <QrCode className="size-4" />
                  Activation code
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <RoleButton
              onClick={() => {
                // Always reopen on the "ask for the resident ID" step — that is
                // the fast path, and typing everything by hand is the fallback.
                clearPrefill();
                setAddStep("identify");
                setShowAddForm((value) => !value);
              }}
              tone="admin"
              type="button"
            >
              <Plus className="size-4" />
              Register a resident
            </RoleButton>
          </>
        }
        description="Everyone living here, their room and their status."
        title="Residents"
      />

      {message ? (
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm">
          {message}
        </div>
      ) : null}

      {formQrOpen ? <FormQrDialog onClose={() => setFormQrOpen(false)} /> : null}

      <AdmissionFormsPanel onRegister={registerFromForm} />

      <JoinRequestsPanel open={joinOpen} />

      {/* Floor & room is on and some residents — usually those from before — have no room yet. */}
      {roomLayout.data?.tracking && roomLayout.data.rooms.length > 0 && roomLayout.data.unassigned.length > 0 ? (
        <Link
          className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/5 px-4 py-3 text-sm hover:bg-warning/10"
          href={workspaceHref("/hostel-admin/rooms")}
        >
          <span className="mr-auto">
            <strong>
              {roomLayout.data.unassigned.length === 1
                ? "1 resident has no room yet."
                : `${roomLayout.data.unassigned.length} residents have no room yet.`}
            </strong>{" "}
            Pick a floor and room for each in Rooms, or on their own panel here.
          </span>
          <span className="font-semibold text-primary">Rooms →</span>
        </Link>
      ) : null}

      {addForm.mounted ? (
        <EaseBox open={addForm.shown}>
        <SectionCard
          actions={
            <Button
              className="size-8"
              onClick={() => setShowAddForm(false)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <X className="size-4" />
            </Button>
          }
          description={
            addStep === "identify"
              ? "Start with the resident's ID — their saved details fill the form for you."
              : "Review the details, assign a room, then save."
          }
          title="Register a resident"
        >
          {addStep === "identify" ? (
            <div className="space-y-4 rounded-xl border border-dashed border-role-admin/40 bg-role-admin-soft/15 p-5">
              <div>
                <p className="flex items-center gap-2 text-base font-bold text-foreground">
                  <ScanLine className="size-4 text-role-admin" />
                  Ask for their resident ID
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  They open their account menu, tap &quot;Show resident QR code&quot; and
                  read out the ID printed under it — or you scan the QR in the mobile app.
                  Everything they already filled in loads here, so nothing gets typed
                  twice.
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  aria-label="Resident ID"
                  autoFocus
                  className="h-12 flex-1 rounded-lg border border-border bg-background px-3 font-mono text-base uppercase tracking-widest text-foreground outline-none transition placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-muted-foreground focus:border-role-admin"
                  onChange={(event) => setLookupId(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleResidentLookup();
                    }
                  }}
                  placeholder="HH-4K7M-9XQ2"
                  value={lookupId}
                />
                <RoleButton
                  className="h-12"
                  disabled={lookupBusy || !lookupId.trim()}
                  onClick={handleResidentLookup}
                  tone="admin"
                  type="button"
                >
                  {lookupBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ScanLine className="size-4" />
                  )}
                  {lookupBusy ? "Loading…" : "Load their details"}
                </RoleButton>
              </div>
              {lookupError ? (
                <p className="text-xs font-semibold text-danger">{lookupError}</p>
              ) : null}
              <button
                className="text-xs font-bold text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
                onClick={() => {
                  clearPrefill();
                  setAddStep("form");
                }}
                type="button"
              >
                They do not have one — enter the details manually
              </button>
            </div>
          ) : null}

          {addStep === "form" && fromForm ? (
            <div className="mb-4 flex items-center gap-3 rounded-xl border border-brand-teal/30 bg-brand-teal/5 p-3">
              <InitialsAvatar
                image={fromForm.photo}
                name={`${fromForm.firstName} ${fromForm.lastName}`.trim()}
                size="md"
                tone="admin"
              />
              <p className="min-w-0 flex-1 text-sm text-foreground">
                <strong>From their Form QR.</strong> Their details and family are filled in — pick the room and save.
              </p>
            </div>
          ) : null}

          {addStep === "form" && prefill ? (
            <div className="mb-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SoftBadge tone="green">
                  <ShieldCheck className="size-3" />
                  Loaded from {lookupId.trim().toUpperCase()}
                </SoftBadge>
                <Button
                  onClick={() => {
                    clearPrefill();
                    setAddStep("identify");
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Use a different ID
                </Button>
              </div>
              {prefillOccupancy ? (
                <p
                  className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger"
                  role="alert"
                >
                  {prefillOccupancy.sameHostel
                    ? `${prefill.resident.firstName} already lives in your hostel. Open their record instead of adding them again.`
                    : `${prefill.resident.firstName} already lives at ${prefillOccupancy.hostelName}. They can't be added here until ${prefillOccupancy.hostelName} moves them out.`}
                </p>
              ) : null}
              {cardBooking && !prefillOccupancy ? (
                <p className="rounded-xl border border-brand-teal/30 bg-brand-teal/10 px-4 py-3 text-sm text-foreground">
                  <strong>This card holds booking {cardBooking.code}.</strong> One {roomTypeLabel(cardBooking.roomType)} bed is held for{" "}
                  {cardBooking.guestName}
                  {cardBooking.holdEndsAt
                    ? ` until ${formatHostelDateTime(cardBooking.holdEndsAt)}`
                    : ""}
                  . Registering them uses that bed and completes the booking; choosing another room type moves it.
                </p>
              ) : null}
              <ImportedProfileSummary photo={prefillPhoto} prefill={prefill} />
            </div>
          ) : null}

          <form
            className={cn("space-y-6", addStep === "identify" && "hidden")}
            key={prefill ? `prefill-${lookupId}` : fromForm ? `form-${fromForm.id}` : "blank"}
            onSubmit={handleCreateResident}
          >
            <FormSection
              description="Who is checking in and how to reach them."
              title="Resident"
            >
              <FormInput
                defaultValue={prefill?.resident.firstName ?? fromForm?.firstName}
                label="First name"
                name="firstName"
                required
              />
              <FormInput
                defaultValue={prefill?.resident.lastName ?? fromForm?.lastName}
                label="Last name"
                name="lastName"
                required
              />
              <FormSelect
                defaultValue={prefill?.resident.residentType ?? fromForm?.residentType ?? "STUDENT"}
                label="Resident type"
                name="residentType"
              >
                <option value="STUDENT">Student</option>
                <option value="WORKING_PROFESSIONAL">Working professional</option>
                <option value="OTHER">Other</option>
              </FormSelect>
              <FormInput
                defaultValue={prefill?.resident.phone ?? fromForm?.phone}
                label="Phone"
                name="phone"
                required
              />
              <LoginEmailInput
                defaultValue={prefill?.resident.email ?? (fromForm?.email || undefined)}
                required={!prefill}
              />
            </FormSection>

            {/* A scanned card or a sent Form QR already answered all of this. */}
            {!prefill && !fromForm ? (
              <>
                <AdmissionFields />
                <DeskCardFields />
              </>
            ) : null}

            <FormSection
              description="Picking a room type sets that type's monthly rent automatically."
              title="Room & stay"
            >
              <div className="grid gap-1">
                <FormSelect
                  label="Room type"
                  name="roomType"
                  onChange={(event) => handleRoomTypeChange(event.target.value)}
                  required
                  value={roomType}
                >
                  <option value="">
                    {roomTypeOptions.length > 0
                      ? "Select room type"
                      : "No room types available"}
                  </option>
                  {roomTypeOptions.map((option) => (
                    <option key={option.roomType} value={option.roomType}>
                      {roomTypeLabel(option.roomType)} ({option.vacantBeds} vacant ·{" "}
                      {currency(option.monthlyRent)}/mo)
                    </option>
                  ))}
                </FormSelect>
                {/* Only room types with a free bed are listed, so an empty
                    dropdown means the hostel is full or has no types set up. */}
                {roomTypeOptions.length === 0 && roomTypesQuery.state !== "loading" ? (
                  <p className="text-[11px] font-normal text-amber-700 dark:text-amber-300">
                    {roomTypesQuery.state === "error"
                      ? "Room types could not be loaded."
                      : "No vacant beds left. Add or update room types in Rooms & Beds."}
                  </p>
                ) : null}
              </div>
              {numberedRooms.length > 0 ? (
                <FormSelect label="Floor & room" name="roomId" required>
                  <option value="">Pick their room</option>
                  {numberedRooms.map((room) => (
                    <option disabled={room.free <= 0} key={room.id} value={room.id}>
                      {`Room ${room.number} · ${floorName(room.floor)} (${room.free > 0 ? `${room.free} of ${room.beds} free` : "full"})`}
                    </option>
                  ))}
                </FormSelect>
              ) : null}
              <FormInput
                hint="A later day keeps them in To check in. Joining charges can be paid now; rent starts that day."
                label="Check-in date"
                name="moveInDate"
                required
                type="date"
              />
              <FormSelect defaultValue="CALENDAR_MONTH" label="Billing" name="billingCycle">
                <option value="CALENDAR_MONTH">Calendar month — to the month end, then each month</option>
                <option value="SAME_DAY">Same day each month — check-in day to that day next month</option>
              </FormSelect>
              {/* Optional: credits the resident whose code brought this person
                  in. A wrong code is rejected before the bed is taken. */}
              <FormInput
                hint="If another resident referred them, enter their referral code."
                label="Referral code"
                name="referralCode"
                placeholder="Optional"
              />
            </FormSection>

            <FormSection
              description="From the rate card. Edit any of them for this resident, with a reason."
              title="Charges"
            >
              <ResidentCharges key={roomType} roomType={roomType} />
            </FormSection>

            <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-end">
              <p className="mr-auto text-xs text-muted-foreground">
                {roomType
                  ? roomType
                  : "Pick a room type to see the charges."}
              </p>
              <Button
                onClick={() => {
                  setShowAddForm(false);
                  setAddStep("identify");
                  clearPrefill();
                }}
                type="button"
                variant="ghost"
              >
                Cancel
              </Button>
              <RoleButton
                disabled={saveBusy || Boolean(prefill && prefillOccupancy)}
                tone="admin"
                type="submit"
              >
                {saveBusy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <UserPlus className="size-4" />
                )}
                {saveBusy ? "Saving…" : "Save Resident"}
              </RoleButton>
            </div>
          </form>
        </SectionCard>
        </EaseBox>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <SectionCard>
          <div className="mb-4 space-y-3">
            <SearchField
              onChange={setSearch}
              placeholder="Search by name, phone, room..."
              value={search}
            />
            {/* The app's three lists, in its words. */}
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 sm:w-fit">
              {(
                [
                  ["ACTIVE", "Living here"],
                  ["PENDING", "To check in"],
                  ["ALL", "Everyone"],
                ] as const
              ).map(([value, label]) => (
                <button
                  className={cn(
                    "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition",
                    statusFilter === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                  key={value}
                  onClick={() => setStatusFilter(value)}
                  type="button"
                >
                  {label}
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {value === "ALL" ? residents.length : residents.filter((resident) => listOf(resident) === value).length}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FilterButton
                active={typeFilter === "ALL" ? 0 : 1}
                onClear={() => setTypeFilter("ALL")}
              >
                <FilterChoice
                  label="Resident type"
                  onChange={setTypeFilter}
                  options={[
                    { label: "All", value: "ALL" },
                    { label: "Student", value: "STUDENT" },
                    { label: "Working", value: "WORKING_PROFESSIONAL" },
                    { label: "Other", value: "OTHER" },
                  ]}
                  value={typeFilter}
                />
              </FilterButton>
              {/* The server total, not the page — the one place an admin checks
                  "how many residents do I have". The filters still narrow only
                  the current page; pushing them into the query is TODO.md B1. */}
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground">
                <Users className="size-3.5" />
                {residentsQuery.pagination?.total ?? filteredResidents.length} residents
              </span>
            </div>
          </div>

          {isPending ? <LoadingRows /> : null}
          {isError ? <EmptyState label="Residents could not be loaded." /> : null}
          {!isPending && !isError && filteredResidents.length === 0 ? (
            <EmptyInline label="No residents match your filters." />
          ) : null}

          {!isPending && !isError && filteredResidents.length > 0 ? (
            <DataTable className="min-w-[720px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-10">
                    <span className="sr-only">Select</span>
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Resident
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Room type
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Phone
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Deposit
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Status
                  </TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredResidents.map((resident) => {
                  const fullName = `${resident.firstName} ${resident.lastName}`.trim();
                  const selected = activeResidentId === resident.id;

                  return (
                    <TableRow
                      className={cn(
                        "cursor-pointer",
                        selected &&
                          "bg-role-admin-soft/50 data-[state=selected]:bg-role-admin-soft/50",
                      )}
                      data-state={selected ? "selected" : undefined}
                      key={resident.id}
                      onClick={() => {
                        setSelectedResidentId(resident.id);
                        setActivationCode("");
                      }}
                    >
                      <TableCell onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={selected}
                          onCheckedChange={() => {
                            setSelectedResidentId(resident.id);
                            setActivationCode("");
                          }}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <InitialsAvatar
                            image={resident.account?.image}
                            name={fullName}
                            size="sm"
                            tone="admin"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground">{fullName}</p>
                            {resident.isDemoData ? (
                              <DemoDataBadge label={resident.demoDataLabel} />
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                {roomTypeLabel(resident.roomType)}
                              </p>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {resident.roomNumber ? `Room ${resident.roomNumber} · ` : ""}
                        {roomTypeLabel(resident.roomType)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {resident.phone}
                      </TableCell>
                      <TableCell className="font-medium text-foreground">
                        {currency(resident.depositAmount)}
                      </TableCell>
                      <TableCell>
                        <ResidentStatusBadge resident={resident} />
                        {toCheckIn(resident) && resident.moveInDate ? (
                          <span className="mt-1 block text-[11px] text-muted-foreground">
                            Moves in {formatHostelDate(resident.moveInDate)}
                          </span>
                        ) : null}
                      </TableCell>
                      {/* The row itself selects on click, so the menu has to
                          keep its own clicks to itself. */}
                      <TableCell onClick={(event) => event.stopPropagation()}>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              className="size-8"
                              size="icon"
                              type="button"
                              variant="ghost"
                            >
                              <MoreHorizontal className="size-4" />
                              <span className="sr-only">Actions for {fullName}</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-56">
                            <DropdownMenuLabel>{fullName}</DropdownMenuLabel>
                            <DropdownMenuItem
                              onSelect={() => void handleGenerateActivation(resident.id)}
                            >
                              <QrCode className="size-4" />
                              Generate activation code
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {STATUS_ACTIONS.filter(
                              (action) => action.status !== listOf(resident),
                            ).map((action) => (
                              <DropdownMenuItem
                                key={action.status}
                                onSelect={() =>
                                  void handleStatusChange(resident, action.status)
                                }
                              >
                                {action.status === "ACTIVE" && toCheckIn(resident) ? "Check in today" : action.label}
                              </DropdownMenuItem>
                            ))}
                            {resident.status !== "MOVED_OUT" ? (
                              <DropdownMenuItem
                                onSelect={() => setMoveOutResident(resident)}
                                variant="destructive"
                              >
                                <LogOut className="size-4" />
                                Check out
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onSelect={() => void handleWriteOff(resident)}>
                                Write off what they owe
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={deleteBusy}
                              onSelect={() => void handleDeleteResident(resident)}
                              variant="destructive"
                            >
                              <Trash2 className="size-4" />
                              Delete resident
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </DataTable>
          ) : null}

          {residentsQuery.pagination && residentsQuery.pagination.totalPages > 1 ? (
            <ListPager
              onPageChange={residentsQuery.setPage}
              page={residentsQuery.pagination.page}
              pageSize={residentsQuery.pagination.pageSize}
              tone="admin"
              total={residentsQuery.pagination.total}
              unit="residents"
            />
          ) : null}
        </SectionCard>

        <div className="space-y-5">
          <SectionCard>
            {selectedResident ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <InitialsAvatar
                    image={selectedResident.account?.image}
                    name={`${selectedResident.firstName} ${selectedResident.lastName}`}
                    size="lg"
                    tone="admin"
                  />
                  <div className="min-w-0">
                    <p className="text-lg font-bold text-foreground">
                      {selectedResident.firstName} {selectedResident.lastName}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {selectedResident.roomNumber ? `Room ${selectedResident.roomNumber} · ` : ""}
                      {roomTypeLabel(selectedResident.roomType)}
                      {selectedResident.specialFee
                        ? ` · Special fee Rs ${selectedResident.specialFee.amount.toLocaleString("en-IN")} (${selectedResident.specialFee.reason})`
                        : ""}
                    </p>
                    <div className="mt-2">
                      <ResidentStatusBadge resident={selectedResident} />
                    </div>
                  </div>
                  {selectedResident.status !== "MOVED_OUT" ? (
                    <Button
                      className="ml-auto shrink-0"
                      onClick={() => setMoveOutResident(selectedResident)}
                      size="sm"
                      type="button"
                      variant="destructive"
                    >
                      <LogOut className="size-4" />
                      Check out
                    </Button>
                  ) : null}
                </div>

                {toCheckIn(selectedResident) ? (
                  <ResidentArrival
                    key={`${selectedResident.id}-${selectedResident.moveInDate}`}
                    onCheckIn={() => handleStatusChange(selectedResident, "ACTIVE")}
                    onSaved={() => void residentsQuery.refreshAsync()}
                    resident={selectedResident}
                  />
                ) : selectedResident.status !== "MOVED_OUT" ? (
                  <ResidentDaysAway key={selectedResident.id} residentId={selectedResident.id} />
                ) : null}

                <PanelSection title="Details">
                  <dl className="space-y-2 rounded-xl border border-border bg-muted/15 p-3 text-sm">
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Full Name</dt>
                      <dd className="font-medium text-foreground">
                        {selectedResident.firstName} {selectedResident.lastName}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Phone</dt>
                      <dd className="font-medium text-foreground">
                        {selectedResident.phone}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Email</dt>
                      <dd className="font-medium text-foreground">
                        {selectedResident.email || "—"}
                      </dd>
                    </div>
                    {/*
                      Whether this person can actually sign in, which nothing on
                      this screen used to say. Registering somebody is supposed
                      to turn their existing account into a resident login; when
                      that does not happen they are on the roll, billed, and
                      unable to reach their own portal — and the only cure is an
                      activation code nobody knew to issue.
                    */}
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Account</dt>
                      <dd
                        className={cn(
                          "text-right font-medium",
                          selectedResident.account ? "text-foreground" : "text-warning",
                        )}
                      >
                        {selectedResident.account
                          ? selectedResident.account.email || "Linked"
                          : "No login yet"}
                        {selectedResident.account?.signedIn === false ? (
                          <span className="block text-xs font-normal text-warning">Not signed in yet</span>
                        ) : null}
                      </dd>
                    </div>
                    <LoginEmailEditor
                      onSaved={() => void residentsQuery.refreshAsync()}
                      resident={selectedResident}
                    />
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Deposit</dt>
                      <dd className="font-medium text-foreground">
                        {currency(selectedResident.depositAmount)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Monthly fee</dt>
                      <dd className="font-medium text-foreground">
                        {currency(selectedResident.monthlyFee ?? 0)}
                      </dd>
                    </div>
                    {selectedResident.billsOn ? (
                      <div className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">Billing</dt>
                        <dd className="font-medium text-foreground">{selectedResident.billsOn}</dd>
                      </div>
                    ) : null}
                    {selectedResident.leavingOn ? (
                      <div className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">Leaving on</dt>
                        <dd className="font-medium text-foreground">
                          {formatHostelDate(selectedResident.leavingOn)}
                          {selectedResident.leavingReason ? ` · ${selectedResident.leavingReason}` : ""}
                        </dd>
                      </div>
                    ) : null}
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">{toCheckIn(selectedResident) ? "Moves in" : "Check-in"}</dt>
                      <dd className="font-medium text-foreground">
                        {selectedResident.moveInDate
                          ? formatHostelDate(selectedResident.moveInDate)
                          : "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Room type</dt>
                      <dd className="font-medium text-foreground">
                        {roomTypeLabel(selectedResident.roomType)}
                      </dd>
                    </div>
                    {roomLayout.data?.tracking && selectedResident.status !== "MOVED_OUT" ? (
                      <div className="grid gap-1.5">
                        <dt className="text-muted-foreground">Floor & room</dt>
                        <dd>
                          {(() => {
                            const room = roomLayout.data.rooms.find((item) => item.id === selectedResident.roomId);

                            return (
                              <div className={cn("flex items-center gap-3 rounded-xl border bg-background px-3 py-2.5", room ? "border-border" : "border-warning/50")}>
                                <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", room ? "bg-primary/10 text-primary" : "bg-warning/10 text-warning")}>
                                  <Glyph className="size-[18px]" name="bed" />
                                </span>
                                <div className="min-w-0 flex-1 leading-tight">
                                  <p className={cn("truncate text-sm font-semibold", room ? "text-foreground" : "text-warning")}>{room ? `Room ${room.number}` : "No room yet"}</p>
                                  <p className="truncate text-xs text-muted-foreground">{room ? floorName(room.floor) : "Give them a bed"}</p>
                                </div>
                                <Button disabled={roomBusy} onClick={() => setRoomDialog(true)} size="sm" type="button" variant="outline">
                                  {room ? "Change" : "Pick room"}
                                </Button>
                              </div>
                            );
                          })()}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </PanelSection>

                <PanelSection title="Documents">
                  <ResidentDocuments key={selectedResident.id} resident={selectedResident} />
                </PanelSection>

                <PanelSection title="Guardian">
                  {contactsQuery.state === "loading" ? <LoadingRows /> : null}
                  {contactsQuery.state === "error" ? (
                    <EmptyInline label="Guardian details could not be loaded." />
                  ) : null}
                  {guardians.map((guardian) => (
                    <ContactCard
                      key={guardian.id}
                      rows={[
                        ["Name", `${guardian.firstName} ${guardian.lastName}`.trim()],
                        ["Phone", guardian.phone],
                        ["Relation", guardian.relation],
                        ["Email", guardian.email || "—"],
                      ]}
                      title={guardian.isPrimary ? "Primary guardian" : "Guardian"}
                    />
                  ))}
                  {contactsQuery.state !== "loading" &&
                  contactsQuery.state !== "error" &&
                  guardians.length === 0 ? (
                    <EmptyInline label="This resident has not added a guardian yet." />
                  ) : null}
                </PanelSection>

                <PanelSection title="Emergency">
                  {contactsQuery.state === "loading" ? <LoadingRows /> : null}
                  {contactsQuery.state === "error" ? (
                    <EmptyInline label="Emergency contacts could not be loaded." />
                  ) : null}
                  {emergencyContacts.map((contact) => (
                    <ContactCard
                      key={contact.id}
                      rows={[
                        ["Name", contact.name],
                        ["Phone", contact.phone],
                        ["Relation", contact.relation],
                      ]}
                      title={contact.isPrimary ? "Primary contact" : "Emergency contact"}
                    />
                  ))}
                  {contactsQuery.state !== "loading" &&
                  contactsQuery.state !== "error" &&
                  emergencyContacts.length === 0 ? (
                    <EmptyInline label="This resident has not added an emergency contact yet." />
                  ) : null}
                </PanelSection>

                {/*
                  Offered where it is the answer, and explained where it is not.
                  A resident who already has a login does not need a code, and a
                  button standing next to a linked account invites an admin to
                  issue one and then wonder why nothing changed. A fresh code is
                  still reachable for the real case — setting the account up
                  again on a new phone — behind a plainer control.
                */}
                <PanelSection title="Activation">
                  {activationCode ? (
                    <div className="rounded-xl border border-role-admin/30 bg-role-admin-soft/50 p-4">
                      <p className="text-sm font-semibold text-foreground">
                        Activation Code
                      </p>
                      <p className="mt-2 font-mono text-2xl font-bold tracking-widest text-role-admin">
                        {activationCode}
                      </p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        Emailed to them if they have an address on file. It is used
                        once, and only after they sign in to their own account.
                      </p>
                    </div>
                  ) : selectedResident.account ? (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        They sign in as{" "}
                        <span className="font-medium text-foreground">
                          {selectedResident.account.email || "their linked account"}
                        </span>{" "}
                        and land on their resident dashboard. No code is needed.
                      </p>
                      <Button
                        className="w-full gap-2"
                        onClick={() => handleGenerateActivation(activeResidentId)}
                        type="button"
                        variant="outline"
                      >
                        <QrCode className="size-4" />
                        Issue a new code anyway
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        This resident has no login yet. The code is how they claim
                        one — they sign in to their own account, enter it, and their
                        resident portal opens.
                      </p>
                      <RoleButton
                        className="w-full"
                        onClick={() => handleGenerateActivation(activeResidentId)}
                        tone="admin"
                        type="button"
                        variant="outline"
                      >
                        <QrCode className="size-4" />
                        Generate Activation Code
                      </RoleButton>
                    </div>
                  )}
                </PanelSection>

                <Button
                  className="w-full gap-2 border-danger/40 text-danger hover:bg-danger/10 hover:text-danger"
                  disabled={deleteBusy}
                  onClick={() => handleDeleteResident(selectedResident)}
                  type="button"
                  variant="outline"
                >
                  {deleteBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Trash2 className="size-4" />
                  )}
                  {deleteBusy ? "Removing…" : "Delete Resident"}
                </Button>
              </div>
            ) : (
              <EmptyInline label="Select a resident to view details." />
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
});

/**
 * The admission form's email — it becomes their login, so a typo opens an
 * account nobody can sign in to. "Did you mean …?" fixes the domain in one click.
 */
function LoginEmailInput({ defaultValue, required }: { defaultValue?: string; required: boolean }) {
  const [value, setValue] = useState(defaultValue ?? "");
  const fix = suggestEmail(value);

  return (
    <FormInput
      hint={
        fix ? (
          <button className="text-left" onClick={() => setValue(fix)} type="button">
            Did you mean <strong className="text-primary">{fix}</strong>?
          </button>
        ) : (
          "This becomes their login. Check the spelling with them."
        )
      }
      label="Email"
      name="email"
      onChange={(event) => setValue(event.target.value)}
      placeholder="name@gmail.com"
      required={required}
      type="email"
      value={value}
    />
  );
}

/**
 * Changes the login email. The server moves their login with it: the old
 * address loses this hostel, the new one is linked and emailed "you can sign in".
 */
function LoginEmailEditor({ onSaved, resident }: { onSaved: () => void; resident: Resident }) {
  const { confirm, confirmDialog } = useConfirm();
  const current = resident.account?.email || resident.email || "";
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (value === null) {
    return (
      <div className="flex justify-end">
        <button className="text-xs font-medium text-primary" onClick={() => setValue(current)} type="button">
          Change login email
        </button>
      </div>
    );
  }

  const fix = suggestEmail(value);

  const save = async () => {
    const next = value.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(next)) {
      toast.error({ title: "Write the full address, like name@gmail.com." });
      return;
    }
    if (next === current.toLowerCase()) {
      setValue(null);
      return;
    }
    const ok = await confirm({
      actionLabel: "Move login",
      description: current
        ? `${current} loses access to this hostel. ${next} becomes their login and gets a sign-in email.${resident.account?.signedIn ? " They have already signed in with the old address." : ""}`
        : `${next} becomes their login and gets a sign-in email.`,
      title: "Move their login?",
    });
    if (!ok) return;
    setSaving(true);
    try {
      await browserApi(`/api/v1/hostel-admin/residents/${resident.id}`, {
        body: JSON.stringify({ email: next }),
        method: "PATCH",
      });
      toast.success({ title: "Login email changed" });
      setValue(null);
      onSaved();
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : "Could not change the email." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-2">
      <FormInput
        hint={
          fix ? (
            <button className="text-left" onClick={() => setValue(fix)} type="button">
              Did you mean <strong className="text-primary">{fix}</strong>?
            </button>
          ) : (
            "They log in with this. Check the spelling with them."
          )
        }
        label="Login email"
        name="loginEmail"
        onChange={(event) => setValue(event.target.value)}
        placeholder="name@gmail.com"
        type="email"
        value={value}
      />
      <div className="flex justify-end gap-2">
        <Button onClick={() => setValue(null)} size="sm" type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={saving} onClick={() => void save()} size="sm" type="button">
          Save
        </Button>
      </div>
      {confirmDialog}
    </div>
  );
}

/** Somebody registered for a later day: check them in early, or move the day. */
function ResidentArrival({
  onCheckIn,
  onSaved,
  resident,
}: {
  onCheckIn: () => Promise<void>;
  onSaved: () => void;
  resident: Resident;
}) {
  const current = resident.moveInDate?.slice(0, 10) ?? "";
  const [date, setDate] = useState(current);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await browserApi(`/api/v1/hostel-admin/residents/${resident.id}`, {
        body: JSON.stringify({ moveInDate: date }),
        method: "PATCH",
      });
      toast.success({ title: "Check-in date changed" });
      onSaved();
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : "Could not change the date." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-muted/15 p-3">
      <div className="min-w-40 flex-1">
        <FormInput
          label="Moves in on"
          name="arrivalDate"
          onChange={(event) => setDate(event.target.value)}
          type="date"
          value={date}
        />
      </div>
      {date && date !== current ? (
        <Button disabled={busy} onClick={() => void save()} size="sm" type="button" variant="outline">
          Save date
        </Button>
      ) : null}
      <Button
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onCheckIn().finally(() => setBusy(false));
        }}
        size="sm"
        type="button"
      >
        {movesInLater(resident.moveInDate) ? "Check in today" : "Check in"}
      </Button>
    </div>
  );
}
