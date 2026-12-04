"use client";

import { AlertTriangle, CheckCircle2, Smartphone } from "@/components/icons";
import Link from "next/link";
import { useState } from "react";

import {
  ApplicantDocumentFields,
  ApplicantPhotoField,
  useApplicantUploads,
  type DocumentKind,
} from "@/app/_components/applicant-uploads";
import { SignaturePad } from "@/components/signature-pad";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PublicShell } from "@/app/_components/shared";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";

/**
 * `/join/apply/{token}` — a hostel's admission form, filled by the person who
 * wants to live there (the Form QR on the warden's scanner screen). The paper
 * "Student Application Form", one column, plain words. Only name and phone are
 * required; the hostel sees the rest when it picks their bed.
 */

type PageView = {
  /** The hostel's Settings → Form details: the guardian's ID document is required. */
  guardianDocRequired?: boolean;
  hostel: { city: string; name: string };
  open: boolean;
};

/** Citizenship / ID scans. Their own is always required; the guardian's per the hostel. */
const DOCUMENT_LABELS: Record<DocumentKind, string> = {
  APPLICANT_ID: "Your ID (Citizenship, NID, Birth Certificate, or ID Card)",
  GUARDIAN_ID: "Guardian's ID (Citizenship, NID, Birth Certificate, or ID Card)",
};

type Draft = Record<string, string>;

type Field = { full?: boolean; key: string; label: string; type?: "date" | "tel" | "email"; placeholder?: string };

const SECTIONS: { fields: Field[]; title: string }[] = [
  {
    title: "About you",
    fields: [
      { key: "firstName", label: "First name" },
      { key: "lastName", label: "Last name" },
      { key: "phone", label: "Contact no.", type: "tel" },
      { key: "email", label: "Email — you log in with it", type: "email" },
      { key: "dateOfBirth", label: "Date of birth", type: "date" },
      { key: "bloodGroup", label: "Blood group", placeholder: "e.g. B+" },
    ],
  },
  {
    title: "Address",
    fields: [
      { key: "district", label: "District" },
      { key: "municipality", label: "Metro / Municipality / Rural" },
      { key: "wardNo", label: "Ward no." },
      { key: "tole", label: "Street / Tole / Chowk" },
    ],
  },
  {
    title: "Identification ID",
    fields: [
      { key: "citizenshipNo", label: "ID (Citizenship, NID, Birth Certificate, or ID Card)" },
      { key: "citizenshipIssuedOn", label: "Date of issue", placeholder: "e.g. 2078-04-12" },
      { key: "citizenshipIssuedAt", full: true, label: "Place of issue" },
    ],
  },
  {
    title: "Study",
    fields: [
      { full: true, key: "institution", label: "Name of the educational institute" },
      { key: "levelOfStudy", label: "Level of study", placeholder: "e.g. Bachelor" },
      { key: "classTime", label: "Class time", placeholder: "e.g. 6 AM – 11 AM" },
      { full: true, key: "stayDuration", label: "How long will you stay?", placeholder: "e.g. 1 year" },
    ],
  },
  {
    title: "Family — at least one contact no.",
    fields: [
      { key: "fatherName", label: "Father's name" },
      { key: "fatherPhone", label: "Contact no.", type: "tel" },
      { full: true, key: "fatherOccupation", label: "Occupation" },
      { key: "motherName", label: "Mother's name" },
      { key: "motherPhone", label: "Contact no.", type: "tel" },
      { full: true, key: "motherOccupation", label: "Occupation" },
      { key: "spouseName", label: "Spouse name" },
      { key: "spousePhone", label: "Contact no.", type: "tel" },
      { full: true, key: "spouseOccupation", label: "Occupation" },
    ],
  },
  {
    title: "Local guardian",
    fields: [
      { key: "localName", label: "Name" },
      { key: "localRelation", label: "Relation" },
      { key: "localPhone", label: "Contact no.", type: "tel" },
      { key: "localOccupation", label: "Occupation" },
      { full: true, key: "localAddress", label: "Address" },
    ],
  },
];

const GENDERS = [
  ["MALE", "Male"],
  ["FEMALE", "Female"],
  ["OTHER", "Other"],
] as const;

const FOOD = [
  ["VEG", "Vegetarian"],
  ["EGGETARIAN", "Only egg"],
  ["NON_VEG", "Non-vegetarian"],
] as const;

const BLOOD = new Set(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);

const inputClass =
  "h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-brand-teal";

/** The form as the server's `admissionFormInputSchema` reads it. */
function toPayload(draft: Draft, agreed: boolean, files: ReturnType<ReturnType<typeof useApplicantUploads>["payload"]>) {
  const v = (key: string) => draft[key]?.trim() ?? "";
  const family = (["father", "mother", "spouse"] as const)
    .filter((who) => v(`${who}Name`).length >= 2)
    .map((who) => ({
      name: v(`${who}Name`),
      occupation: v(`${who}Occupation`),
      phone: v(`${who}Phone`),
      relation: who === "father" ? "Father" : who === "mother" ? "Mother" : "Spouse",
    }));
  const blood = v("bloodGroup").toUpperCase().replace(/\s+/g, "");

  return {
    agreed,
    details: {
      bloodGroup: BLOOD.has(blood) ? blood : "",
      citizenshipIssuedAt: v("citizenshipIssuedAt"),
      citizenshipIssuedOn: v("citizenshipIssuedOn"),
      citizenshipNo: v("citizenshipNo"),
      classTime: v("classTime"),
      dateOfBirth: v("dateOfBirth"),
      district: v("district"),
      family,
      food: v("food"),
      gender: v("gender"),
      institution: v("institution"),
      levelOfStudy: v("levelOfStudy"),
      localGuardian:
        v("localName").length >= 2
          ? {
              address: v("localAddress"),
              name: v("localName"),
              occupation: v("localOccupation"),
              phone: v("localPhone"),
              relation: v("localRelation").length >= 2 ? v("localRelation") : "Local guardian",
            }
          : undefined,
      medicalNotes: v("medicalNotes"),
      municipality: v("municipality"),
      signature: v("signature"),
      stayDuration: v("stayDuration"),
      tole: v("tole"),
      wardNo: v("wardNo"),
    },
    email: v("email"),
    firstName: v("firstName"),
    lastName: v("lastName"),
    phone: v("phone"),
    ...files,
  };
}

export function AdmissionFormPage({ token }: { token: string }) {
  const url = `/api/v1/public/admission-form/${encodeURIComponent(token)}`;
  const page = usePortalResource<PageView>(url, { errorMessage: "This form could not be opened." });
  const [draft, setDraft] = useState<Draft>({});
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const uploads = useApplicantUploads(setError);
  const view = page.data ?? null;
  const guardianDocRequired = Boolean(view?.guardianDocRequired);

  async function send() {
    setError("");

    if (!draft.firstName?.trim() || !draft.lastName?.trim()) return setError("Write your first and last name.");
    if ((draft.phone ?? "").replace(/\D/g, "").length < 7) return setError("Write your contact number.");
    const uploadProblem = uploads.problem(guardianDocRequired, true);
    if (uploadProblem) return setError(uploadProblem);
    // The rest of what their ID card prints: registering them makes the card from this form.
    if (!/^\S+@\S+\.\S+$/.test(draft.email?.trim() ?? "")) return setError("Write your email — you log in with it.");
    if (!draft.dateOfBirth) return setError("Write your date of birth.");
    if (!draft.gender) return setError("Choose your gender.");
    if (!["fatherPhone", "motherPhone", "spousePhone"].some((key) => (draft[key] ?? "").replace(/\D/g, "").length >= 7)) {
      return setError("Write your father's or mother's contact number.");
    }
    if (!draft.signature) return setError("Sign the form.");
    if (!agreed) return setError("Tick that you agree to the hostel's rules.");

    setBusy(true);

    try {
      await browserApi(url, {
        body: JSON.stringify(toPayload(draft, agreed, uploads.payload())),
        method: "POST",
      });
      setSent(true);
      window.scrollTo({ top: 0 });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your form could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  if (page.message && !view) {
    return (
      <Shell hostelName="Admission form">
        <Panel>
          <AlertTriangle className="size-8 text-warning" />
          <h2 className="text-lg font-bold">This form does not open</h2>
          <p className="text-sm text-muted-foreground">{page.message}</p>
          <Button asChild variant="outline">
            <Link href="/">Go to the home page</Link>
          </Button>
        </Panel>
      </Shell>
    );
  }

  if (!view) {
    return (
      <Shell hostelName="">
        <Skeleton className="h-96 w-full rounded-2xl" />
      </Shell>
    );
  }

  if (sent) {
    return (
      <Shell city={view.hostel.city} hostelName={view.hostel.name}>
        <Panel>
          <CheckCircle2 className="size-8 text-success" />
          <h2 className="text-lg font-bold">Sent to {view.hostel.name}</h2>
          <p className="text-sm text-muted-foreground">
            The hostel has your form. They will choose your bed and call you on {draft.phone}.
          </p>
        </Panel>
      </Shell>
    );
  }

  if (!view.open) {
    return (
      <Shell city={view.hostel.city} hostelName={view.hostel.name}>
        <Panel>
          <AlertTriangle className="size-8 text-warning" />
          <h2 className="text-lg font-bold">Not taking forms right now</h2>
          <p className="text-sm text-muted-foreground">Ask {view.hostel.name} at the desk.</p>
        </Panel>
      </Shell>
    );
  }

  const set = (key: string, value: string) => setDraft((current) => ({ ...current, [key]: value }));

  return (
    <Shell city={view.hostel.city} hostelName={view.hostel.name}>
      <section className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Your photo *</h2>
        <ApplicantPhotoField
          hint="Face clear and well lit. The hostel checks you against it."
          title="Take your photo"
          uploads={uploads}
        />
      </section>

      <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Documents</h2>
        <ApplicantDocumentFields guardianRequired={guardianDocRequired} labels={DOCUMENT_LABELS} uploads={uploads} />
      </section>

      {SECTIONS.map((section) => (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-sm" key={section.title}>
          <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">{section.title}</h2>
          <div className="grid grid-cols-2 gap-3">
            {section.fields.map((field) => (
              <label className={`block space-y-1.5 ${field.full ? "col-span-2" : ""}`} key={field.key}>
                <span className="text-sm font-semibold">{field.label}</span>
                <input
                  className={inputClass}
                  max={field.type === "date" ? new Date().toISOString().slice(0, 10) : undefined}
                  onChange={(event) => set(field.key, event.target.value)}
                  placeholder={field.placeholder}
                  type={field.type ?? "text"}
                  value={draft[field.key] ?? ""}
                />
              </label>
            ))}
          </div>

          {section.title === "About you" ? (
            <fieldset className="space-y-2 pt-1">
              <legend className="mb-2 text-sm font-semibold">Gender</legend>
              <div className="flex flex-wrap gap-2">
                {GENDERS.map(([value, label]) => (
                  <button
                    aria-pressed={draft.gender === value}
                    className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
                      draft.gender === value ? "border-brand-teal bg-brand-teal-soft" : "border-border"
                    }`}
                    key={value}
                    onClick={() => set("gender", draft.gender === value ? "" : value)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}

          {section.title === "About you" ? (
            <fieldset className="space-y-2 pt-1">
              <legend className="mb-2 text-sm font-semibold">Food</legend>
              <div className="flex flex-wrap gap-2">
                {FOOD.map(([value, label]) => (
                  <button
                    aria-pressed={draft.food === value}
                    className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
                      draft.food === value ? "border-brand-teal bg-brand-teal-soft" : "border-border"
                    }`}
                    key={value}
                    onClick={() => set("food", draft.food === value ? "" : value)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}

          {section.title === "About you" ? (
            <label className="block space-y-1.5">
              <span className="text-sm font-semibold">
                Any disease? <span className="font-normal text-muted-foreground">Optional</span>
              </span>
              <textarea
                className="min-h-20 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-brand-teal"
                maxLength={500}
                onChange={(event) => set("medicalNotes", event.target.value)}
                value={draft.medicalNotes ?? ""}
              />
            </label>
          ) : null}
        </section>
      ))}

      <section className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Signature</h2>
        <p className="text-sm text-muted-foreground">It goes on the back of your ID card.</p>
        <SignaturePad onChange={(value) => set("signature", value)} value={draft.signature ?? ""} />
      </section>

      <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <label className="flex items-start gap-3 text-sm">
          <input
            checked={agreed}
            className="mt-0.5 size-5 shrink-0 accent-brand-teal"
            onChange={(event) => setAgreed(event.target.checked)}
            type="checkbox"
          />
          <span>
            I agree to the rules of {view.hostel.name} and will follow them. If I break them, I accept the
            action the hostel takes.
          </span>
        </label>

        {error ? <p className="text-sm font-medium text-destructive">{error}</p> : null}

        <Button className="h-11 w-full" disabled={busy} onClick={send} type="button">
          {busy ? "Sending…" : `Send to ${view.hostel.name}`}
        </Button>
      </section>

      <a
        className="mx-auto flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        href={`hostelpalika://join/apply/${token}`}
      >
        <Smartphone className="size-3.5" />
        Have the HostelPalika app? Open this in the app
      </a>
    </Shell>
  );
}

function Shell({ children, city, hostelName }: { children: React.ReactNode; city?: string; hostelName: string }) {
  return (
    <PublicShell footer={false}>
      <main className="mx-auto w-full max-w-xl pb-16">
        <div className="rounded-b-[2rem] bg-brand-teal px-5 pb-16 pt-8 text-white">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/75">Filling form for</p>
          <h1 className="mt-1 text-2xl font-bold leading-tight">{hostelName || " "}</h1>
          {city ? <p className="mt-0.5 text-sm text-white/80">{city}</p> : null}
        </div>
        <div className="-mt-10 space-y-4 px-4">{children}</div>
      </main>
    </PublicShell>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
      {children}
    </section>
  );
}
