import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { suggestEmail } from "@hostel/constants/email-typos";

import { ApplicantDocumentsPicker } from "@/components/manage/applicant-documents";
import { ApplicantPhotoPicker } from "@/components/manage/applicant-photo";
import { SignaturePad } from "@/components/signature-pad";
import { Card, SectionHeader } from "@/components/ui/card";
import { BirthDateField } from "@/components/ui/birth-date-field";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/layout";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import {
  type ApplicantDocuments,
  type ApplicantDraft,
  type ApplicantField,
  type ApplicantPhoto,
  type DocumentKind,
  BLOOD_GROUPS,
  FOOD_OPTIONS,
  GENDER_OPTIONS,
} from "@/lib/resident-details";

/**
 * The hostel's admission form — the paper "Student Application Form" — as
 * inputs. One component for both people who fill it: the warden typing it for
 * somebody with no ID card, and the person themself through the Form QR. So
 * the labels are the paper's, and say nobody's "your" or "their".
 *
 * Section headings sit outside their cards and the cards hold only boxes, the
 * required ones starred. Both need what their ID card prints — photo, email,
 * birth date, gender, a parent's number, a signature — because the card is
 * made from this form when they are registered. `own` only changes the words.
 */
export function ApplicantForm({
  documents,
  draft,
  extra,
  guardianDocRequired,
  onChange,
  onDocument,
  onPhoto,
  onSigning,
  own = false,
  photo,
  short = false,
}: {
  /** Citizenship / ID scans: their own always required, the guardian's per the hostel's setting. */
  documents: ApplicantDocuments;
  draft: ApplicantDraft;
  /** Rendered at the foot of the first card — the intake's "They are a" picker. */
  extra?: ReactNode;
  /** Settings → Form details. */
  guardianDocRequired: boolean;
  onChange: (field: ApplicantField, value: string) => void;
  onDocument: (kind: DocumentKind, document: ApplicantPhoto | null) => void;
  onPhoto: (photo: ApplicantPhoto | null) => void;
  /** The signature box is being drawn on: the screen stops scrolling under the pen. */
  onSigning: (active: boolean) => void;
  /** The person filling their own form, not the warden for them. */
  own?: boolean;
  photo: ApplicantPhoto | null;
  /**
   * Someone who already lives here: only what their ID card prints and one
   * family number. Address, study, local guardian and health are left out.
   */
  short?: boolean;
}) {
  const star = " *";
  const box = (
    field: ApplicantField,
    label: string,
    options: {
      hint?: string;
      keyboard?: "email-address" | "number-pad" | "numbers-and-punctuation" | "phone-pad";
      multiline?: boolean;
      placeholder?: string;
      words?: boolean;
    } = {},
  ) => (
    <Input
      autoCapitalize={options.keyboard === "email-address" ? "none" : options.words ? "words" : "sentences"}
      hint={options.hint}
      keyboardType={options.keyboard}
      label={label}
      multiline={options.multiline}
      onChangeText={(value: string) => onChange(field, value)}
      placeholder={options.placeholder}
      value={draft[field]}
    />
  );

  const pair = (left: ReactNode, right: ReactNode) => (
    <View className="flex-row gap-3">
      <View className="flex-1">{left}</View>
      <View className="flex-1">{right}</View>
    </View>
  );

  const toggle = (field: ApplicantField, value: string) => onChange(field, draft[field] === value ? "" : value);

  const family = (who: "father" | "mother" | "spouse", label: string) => (
    <View className="gap-3">
      {box(`${who}Name`, label, { words: true })}
      {pair(
        box(`${who}Phone`, "Contact no.", { keyboard: "phone-pad" }),
        box(`${who}Occupation`, "Occupation"),
      )}
    </View>
  );

  return (
    <View className="gap-5">
      <View>
        <SectionHeader
          subtitle={own ? "Take one now or upload one — face clear and well lit" : "Take one now or upload one"}
          title={`Photo${star}`}
        />
        <Card>
          <ApplicantPhotoPicker onChange={onPhoto} value={photo} />
        </Card>
      </View>

      <View>
        <SectionHeader subtitle="A clear photo of the front, or a scan" title="Documents" />
        <Card>
          <ApplicantDocumentsPicker
            guardianRequired={guardianDocRequired}
            onChange={onDocument}
            value={documents}
          />
        </Card>
      </View>

      <View>
        <SectionHeader title="Personal" />
        <Card className="gap-3">
          {pair(box("firstName", "First name *", { words: true }), box("lastName", "Last name *", { words: true }))}
          {box("phone", "Contact no. *", { keyboard: "phone-pad" })}
          {box("email", "Email *", {
            hint: own ? "You log in with this. Check the spelling." : "This becomes their login. Check the spelling with them.",
            keyboard: "email-address",
            placeholder: own ? "Gmail you will log in with" : "name@gmail.com",
          })}
          <EmailSuggestion onPick={(value) => onChange("email", value)} value={draft.email} />
          {own ? null : <EmailInUse value={draft.email} />}
          <BirthDateField
            label={`Date of birth${star}`}
            onChange={(picked) => {
              onChange("dateOfBirth", picked.ad);
              onChange("dateOfBirthCalendar", picked.calendar);
              onChange("dateOfBirthAsEntered", picked.asEntered);
            }}
            value={{ ad: draft.dateOfBirth, asEntered: draft.dateOfBirthAsEntered, calendar: draft.dateOfBirthCalendar }}
          />

          <View className="gap-2">
            <Text variant="label">{`Gender${star}`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {GENDER_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  onPress={() => toggle("gender", option.value)}
                  tone={draft.gender === option.value ? "brand" : "neutral"}
                />
              ))}
            </View>
          </View>

          {short ? null : (
          <>
          <View className="gap-2">
            <Text variant="label">Blood group</Text>
            <View className="flex-row flex-wrap gap-2">
              {BLOOD_GROUPS.map((group) => (
                <Chip
                  key={group}
                  label={group}
                  onPress={() => toggle("bloodGroup", group)}
                  tone={draft.bloodGroup === group ? "brand" : "neutral"}
                />
              ))}
            </View>
          </View>

          <View className="gap-2">
            <Text variant="label">Food</Text>
            <View className="flex-row flex-wrap gap-2">
              {FOOD_OPTIONS.map((option) => (
                <Chip
                  icon="restaurant"
                  key={option.value}
                  label={option.label}
                  onPress={() => toggle("food", option.value)}
                  tone={draft.food === option.value ? "brand" : "neutral"}
                />
              ))}
            </View>
          </View>
          </>
          )}

          {extra}
        </Card>
      </View>

      {short ? null : (
      <>
      <View>
        <SectionHeader title="Address" />
        <Card className="gap-3">
          {pair(box("district", "District", { words: true }), box("wardNo", "Ward no.", { keyboard: "number-pad" }))}
          {box("municipality", "Metro / Municipality / Rural", { words: true })}
          {box("tole", "Street / Tole / Chowk", { words: true })}
        </Card>
      </View>

      <View>
        <SectionHeader title="Identification ID" />
        <Card className="gap-3">
          {box("citizenshipNo", "ID (Citizenship, NID, Birth Certificate, or ID Card)")}
          {pair(
            box("citizenshipIssuedOn", "Date of issue", { keyboard: "numbers-and-punctuation", placeholder: "2078-04-12" }),
            box("citizenshipIssuedAt", "Place of issue", { words: true }),
          )}
        </Card>
      </View>

      <View>
        <SectionHeader title="Study" />
        <Card className="gap-3">
          {box("institution", "Name of the educational institute", { words: true })}
          {pair(
            box("levelOfStudy", "Level of study", { placeholder: "Bachelor" }),
            box("classTime", "Class time", { placeholder: "6 – 11 AM" }),
          )}
          {box("stayDuration", "How long in the hostel", { placeholder: "1 year" })}
        </Card>
      </View>
      </>
      )}

      <View>
        <SectionHeader
          subtitle="At least one name with a contact number"
          title={`Family${star}`}
        />
        <Card className="gap-5">
          {family("father", "Father's name")}
          {family("mother", "Mother's name")}
          {short ? null : family("spouse", "Spouse name")}
        </Card>
      </View>

      {short ? null : (
      <>
      <View>
        <SectionHeader subtitle="Someone near the hostel" title="Local guardian" />
        <Card className="gap-3">
          {pair(box("localName", "Name", { words: true }), box("localRelation", "Relation", { placeholder: "Uncle" }))}
          {pair(box("localPhone", "Contact no.", { keyboard: "phone-pad" }), box("localOccupation", "Occupation"))}
          {box("localAddress", "Address", { words: true })}
        </Card>
      </View>

      <View>
        <SectionHeader title="Health" />
        <Card>{box("medicalNotes", "Any disease? (if any)", { multiline: true, placeholder: "Optional" })}</Card>
      </View>
      </>
      )}

      <View>
        <SectionHeader subtitle="It goes on the back of the ID card" title={`Signature${star}`} />
        <Card>
          <SignaturePad
            onActiveChange={onSigning}
            onChange={(value) => onChange("signature", value)}
            value={draft.signature}
          />
        </Card>
      </View>
    </View>
  );
}

/** Staff only: the refusal register would give for this email (used here, or living elsewhere), as they type. */
function EmailInUse({ value }: { value: string }) {
  const email = value.trim().toLowerCase();
  const [checked, setChecked] = useState<{ email: string; message: string | null }>({ email: "", message: null });

  useEffect(() => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return;
    const timer = setTimeout(() => {
      api
        .get<ApiEnvelope<{ message: string | null }>>("/hostel-admin/residents/email-check", { params: { email } })
        .then((response) => setChecked({ email, message: unwrap(response).message }))
        .catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
  }, [email]);

  const taken = checked.email === email ? checked.message : null;

  return taken ? (
    <Text accessibilityRole="alert" className="font-semibold text-destructive" variant="caption">
      {taken}
    </Text>
  ) : null;
}

/** "Did you mean ram@gmail.com?" — one tap swaps the address in. Exported for the change-email sheet. */
export function EmailSuggestion({ onPick, value }: { onPick: (value: string) => void; value: string }) {
  const fix = suggestEmail(value);
  if (!fix) return null;
  return (
    <Pressable
      accessibilityLabel={`Use ${fix}`}
      accessibilityRole="button"
      className="-mt-1 flex-row flex-wrap rounded-xl bg-warning-soft px-3 py-2"
      onPress={() => onPick(fix)}
    >
      <Text className="text-sm text-foreground">Did you mean </Text>
      <Text className="text-sm font-semibold text-primary">{fix}</Text>
      <Text className="text-sm text-foreground">?</Text>
    </Pressable>
  );
}
