import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { ApplicantForm } from "@/components/manage/applicant-form";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import {
  type AdmissionFormPage,
  checkAdmissionForm,
  getAdmissionFormPage,
  sendAdmissionForm,
} from "@/lib/admission-form-api";
import { readApiError } from "@/lib/api-contract";
import {
  type ApplicantDocuments,
  type ApplicantDraft,
  type ApplicantField,
  type ApplicantPhoto,
  applicantProblem,
  cardProblem,
  type DocumentKind,
  detailsFromDraft,
  documentsPayload,
  documentsProblem,
  emptyApplicantDraft,
  photoPayload,
} from "@/lib/resident-details";
import { toastError } from "@/lib/toast";

/**
 * `/join/apply/{token}` — a hostel's admission form, filled by the person who
 * wants to live there. Opened by scanning the Form QR on the warden's scanner
 * screen (or the link they shared); the web page
 * `apps/web/src/app/(public)/join/apply/[token]` is the same form for anybody
 * without the app. No account needed — it is the paper form, on their phone.
 *
 * Under `/join/` on purpose: the app link the installed build already claims is
 * `/join/`, so this opens in the app with no new native build.
 */
export default function ApplyScreen() {
  const { colors } = useAppTheme();
  // `existing=1`: an old join-link QR, made for people already living here.
  const { existing, token = "" } = useLocalSearchParams<{ existing?: string; token: string }>();
  const [livesHere, setLivesHere] = useState(existing === "1");
  const [emailAgain, setEmailAgain] = useState("");
  const [roomNote, setRoomNote] = useState("");
  const [check, setCheck] = useState<{ email: string | null; phone: string | null }>({ email: null, phone: null });
  const page = useResource<AdmissionFormPage>(
    useCallback(() => getAdmissionFormPage(token), [token]),
    { cacheKey: `admission-form:${token}` },
  );
  const [draft, setDraft] = useState<ApplicantDraft>(emptyApplicantDraft);
  const [agreed, setAgreed] = useState(false);
  const [photo, setPhoto] = useState<ApplicantPhoto | null>(null);
  const [documents, setDocuments] = useState<ApplicantDocuments>({});
  const setDocument = useCallback(
    (kind: DocumentKind, document: ApplicantPhoto | null) =>
      setDocuments((current) => ({ ...current, [kind]: document ?? undefined })),
    [],
  );
  const [signing, setSigning] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const set = useCallback(
    (field: ApplicantField, value: string) => setDraft((current) => ({ ...current, [field]: value })),
    [],
  );

  // Asked a moment after they stop typing, so a mistake shows before they reach the end.
  useEffect(() => {
    const email = draft.email.trim();
    const phone = draft.phone.trim();

    if (!email && phone.replace(/\D/g, "").length < 7) return;

    const timer = setTimeout(() => {
      checkAdmissionForm(token, { email, phone })
        .then(setCheck)
        .catch(() => undefined);
    }, 600);

    return () => clearTimeout(timer);
  }, [draft.email, draft.phone, token]);

  // Said only while the field still holds something to say it about.
  const said = { email: draft.email.trim() ? check.email : null, phone: draft.phone.trim() ? check.phone : null };
  const header = <AppBar showBack title="Admission form" />;

  if (page.loading) {
    return (
      <Screen header={header} scroll>
        <View className="gap-4 pt-1">
          <SkeletonCard rows={2} />
          <SkeletonCard rows={4} />
        </View>
      </Screen>
    );
  }

  if (page.error || !page.data) {
    return (
      <Screen header={header}>
        <ErrorState message={page.error ?? "This form could not be opened."} onRetry={page.reload} />
      </Screen>
    );
  }

  const hostel = page.data.hostel;
  const guardianDocRequired = Boolean(page.data.guardianDocRequired);

  async function send() {
    const ready = photoPayload(photo);
    const problem =
      (photo && !ready ? "Your photo is still uploading." : null) ??
      (ready ? null : "Add your photo — take one or upload one.") ??
      documentsProblem(documents, guardianDocRequired) ??
      applicantProblem(draft) ??
      (emailAgain.trim().toLowerCase() === draft.email.trim().toLowerCase()
        ? null
        : "The two emails are not the same. Check your email.") ??
      said.email ??
      (said.phone?.startsWith("This number is already") ? said.phone : null) ??
      cardProblem(draft) ??
      (agreed ? null : "Tick that you agree to the hostel's rules.");

    if (problem) {
      toastError("Check the form", problem);
      return;
    }

    setSending(true);

    try {
      await sendAdmissionForm(token, {
        agreed: true,
        details: detailsFromDraft(draft),
        email: draft.email.trim(),
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        livesHere,
        phone: draft.phone.trim(),
        roomNote: livesHere ? roomNote.trim().slice(0, 40) : "",
        photo: ready!,
        documents: documentsPayload(documents),
        residentType: "STUDENT",
      });
      setSent(true);
    } catch (error) {
      toastError("Not sent", readApiError(error, "Your form could not be sent."));
    } finally {
      setSending(false);
    }
  }

  const banner = (
    <View className="-mt-1">
      <View className="gap-1 rounded-b-3xl bg-primary px-5 pb-6 pt-4">
        <Text className="text-xs font-bold uppercase tracking-wide text-primary-foreground/75">
          Filling form for
        </Text>
        <Text className="text-xl font-bold text-primary-foreground">{hostel.name}</Text>
        {hostel.city ? <Text className="text-sm text-primary-foreground/80">{hostel.city}</Text> : null}
      </View>
    </View>
  );

  if (sent || !page.data.open) {
    return (
      <Screen
        footer={sent ? <Button label="Done" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} /> : undefined}
        header={header}
        scroll
      >
        <View className="gap-5">
          {banner}
          <Card className="items-center gap-3 py-6">
            <Glyph
              color={sent ? colors.success : colors.warning}
              name={sent ? "checkmark-circle" : "alert-circle"}
              size={44}
            />
            <Text className="text-center" variant="subtitle">
              {sent ? `Sent to ${hostel.name}` : "Not taking forms right now"}
            </Text>
            <Text className="text-center" variant="muted">
              {sent
                ? livesHere
                  ? `They have your form. Once they add you, log in with ${draft.email.trim()}.`
                  : `They have your form. They will choose your bed and call you on ${draft.phone.trim()}.`
                : `Ask ${hostel.name} at the desk.`}
            </Text>
          </Card>
        </View>
      </Screen>
    );
  }

  return (
    <Screen
      footer={<Button label={`Send to ${hostel.name}`} loading={sending} onPress={() => void send()} />}
      header={header}
      scroll
      scrollEnabled={!signing}
    >
      <View className="gap-5">
        {banner}

        <Card className="flex-row items-center gap-3">
          <View className="flex-1 gap-0.5">
            <Text variant="subtitle">I already live in this hostel</Text>
            <Text variant="muted">
              {livesHere ? "Short form: your details, photo and ID only." : "Leave this off if you are new here."}
            </Text>
          </View>
          <Toggle accessibilityLabel="I already live in this hostel" onChange={setLivesHere} value={livesHere} />
        </Card>

        <ApplicantForm
          documents={documents}
          draft={draft}
          extra={
            <View className="gap-3">
              {said.phone ? <Text className="text-sm text-warning">{said.phone}</Text> : null}
              {said.email ? <Text className="text-sm text-destructive">{said.email}</Text> : null}
              <Input
                autoCapitalize="none"
                hint={
                  emailAgain && emailAgain.trim().toLowerCase() !== draft.email.trim().toLowerCase()
                    ? "Not the same as the email above."
                    : undefined
                }
                keyboardType="email-address"
                label="Email again *"
                onChangeText={setEmailAgain}
                value={emailAgain}
              />
              {livesHere ? (
                <Input label="Your room no." onChangeText={setRoomNote} placeholder="Optional · e.g. 202" value={roomNote} />
              ) : null}
            </View>
          }
          guardianDocRequired={guardianDocRequired}
          onChange={set}
          onDocument={setDocument}
          onPhoto={setPhoto}
          onSigning={setSigning}
          own
          photo={photo}
          short={livesHere}
        />

        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: agreed }}
          className="flex-row items-start gap-3 rounded-2xl border border-border bg-card p-4 active:opacity-70"
          onPress={() => setAgreed(!agreed)}
        >
          <Glyph
            color={agreed ? colors.primary : colors.mutedForeground}
            name={agreed ? "checkbox" : "square"} variant={agreed ? "solid" : "line"}
            size={22}
          />
          <Text className="flex-1 text-sm">
            {`I agree to the rules of ${hostel.name} and will follow them. If I break them, I accept the action the hostel takes.`}
          </Text>
        </Pressable>
      </View>
    </Screen>
  );
}
