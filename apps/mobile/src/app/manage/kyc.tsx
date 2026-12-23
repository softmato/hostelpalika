import { usePreventRemove } from "expo-router/react-navigation";
import { useNavigation } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AgreementStep } from "@/components/kyc/agreement-step";
import { DetailsStep } from "@/components/kyc/details-step";
import { DocumentsStep } from "@/components/kyc/documents-step";
import { FacilitiesStep } from "@/components/kyc/facilities-step";
import { FoodStep } from "@/components/kyc/food-step";
import { KycHelp, useCallSupport } from "@/components/kyc/kyc-help";
import { KycLangContext, useKycText } from "@/components/kyc/kyc-lang";
import { LocationStep } from "@/components/kyc/location-step";
import { PhotosStep } from "@/components/kyc/photos-step";
import { RatesStep } from "@/components/kyc/rates-step";
import { RulesStep } from "@/components/kyc/rules-step";
import { LeavePromiseCard } from "@/components/leave-promise-card";
import { KYC_CACHE_KEY, KycRing } from "@/components/manage/kyc-card";
import { KycDraftContext, type KycDraft } from "@/components/manage/kyc-draft";
import { KycPayments } from "@/components/manage/kyc-payments";
import { KycOpeningStep, KycRoomsStep } from "@/components/manage/kyc-setup-steps";
import { PayoutAccountPanel } from "@/components/manage/payout-account-card";
import { StepSkeleton } from "@/components/step-flow";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph, type GlyphName } from "@/components/ui/glyph";
import { IconButton } from "@/components/ui/icon-button";
import { ListRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppSelector } from "@/hooks/redux";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useGuideLang } from "@/hooks/use-guide";
import { useResource } from "@/hooks/use-resource";
import { getHostelKyc, submitHostelKyc, type HostelKyc } from "@/lib/admin-api";
import { readApiError } from "@/lib/api-contract";
import { revalidateSession } from "@/lib/auth-session";
import { openConfirm } from "@/lib/confirm";
import { kycChapters, kycNeed, kycOrder, kycPending, kycProgress, nextOpenStep } from "@/lib/kyc-order";
import { stepsLeft } from "@hostel/constants/kyc-ne";
import { toastError, toastSuccess } from "@/lib/toast";
import { useUnloadGuard } from "@/lib/unload-guard";

/** Title ≤ 3 words, and a hint only where the screen does not already say it. */
const STEPS: Record<string, { hint?: string; icon: GlyphName; title: string }> = {
  agreement: { icon: "create", title: "Agreement" },
  details: { icon: "home", title: "Who lives here" },
  documents: { icon: "document-text", title: "Documents" },
  facilities: { hint: "Tap what you have", icon: "bed", title: "Facilities" },
  food: { icon: "restaurant", title: "Food menu" },
  location: { icon: "location", title: "Map pin" },
  opening: { hint: "Your bank balance when you start", icon: "wallet", title: "Opening balance" },
  payments: { hint: "How residents pay you rent", icon: "cash", title: "Rent payments" },
  payout: { hint: "Where we send booking money", icon: "card", title: "Booking money" },
  photos: { icon: "image", title: "Photos" },
  rates: { icon: "pricetags", title: "Room types" },
  rooms: { hint: "How many rooms of each type", icon: "business", title: "Rooms & floors" },
  rules: { icon: "reader", title: "House rules" },
};

type Mode = { kind: "hub" } | { kind: "step"; key: string };

/**
 * Hostel KYC (TODO.md H1): a checklist, one job per step screen, and a status
 * once sent. Until our team approves it only the six required steps are here,
 * and there is one green button at a time: the next step, then Send. Steps save
 * on Next and on the way back; an empty required step says what it wants, or is
 * left with "Do it later". Each step's own file is under `components/kyc/`.
 */
export default function KycScreen() {
  const kyc = useResource(getHostelKyc, { cacheKey: KYC_CACHE_KEY });
  const [lang] = useGuideLang();
  return (
    <KycLangContext.Provider value={lang}>
      <KycFlow resource={kyc} />
    </KycLangContext.Provider>
  );
}

function KycFlow({ resource: kyc }: { resource: ReturnType<typeof useResource<HostelKyc>> }) {
  const navigation = useNavigation();
  const [mode, setMode] = useState<Mode>({ kind: "hub" });
  const [saving, setSaving] = useState(false);
  // What the step on screen still wants, once Next was pressed without it.
  const [need, setNeed] = useState<string | null>(null);
  // The signature pad needs the vertical drag; the page stops scrolling while it is held.
  const [signing, setSigning] = useState(false);
  const entries = useRef(new Map<string, KycDraft>());
  const [status, setStatus] = useState({ busy: false, dirty: false });
  const register = useCallback((id: string, draft: KycDraft | null) => {
    if (draft) entries.current.set(id, draft);
    else entries.current.delete(id);
    const values = [...entries.current.values()];
    const dirty = values.some((value) => value.dirty);
    const busy = values.some((value) => value.busy);
    setStatus((previous) => (previous.dirty === dirty && previous.busy === busy ? previous : { busy, dirty }));
  }, []);
  const { refresh, setData } = kyc;
  const reload = useCallback(() => refresh(), [refresh]);
  const blocked = saving || status.busy;

  const account = useAppSelector((state) => state.auth.account);
  const reviewStatus = kyc.data?.review?.status ?? null;
  // The frozen menus read `/auth/me`; a decision seen here brings them up to date.
  useEffect(() => {
    if (reviewStatus && account?.hostelKyc && account.hostelKyc.status !== reviewStatus) void revalidateSession();
  }, [reviewStatus, account?.hostelKyc]);

  /** Saves every dirty draft on screen; false when one cannot be saved as it stands. */
  const saveDrafts = async () => {
    setSaving(true);
    try {
      for (const draft of [...entries.current.values()]) {
        if (draft.dirty && !(await draft.save())) return false;
      }
      return true;
    } catch (error) {
      toastError("Not saved", readApiError(error));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const goTo = (next: Mode) => {
    setNeed(null);
    setMode(next);
  };

  /** Next saves and moves on only when the step is really done; "Do it later" moves on as it is. */
  const leaveBy = async (data: HostelKyc, key: string, later: boolean) => {
    if (blocked) return;
    setNeed(null);
    if (status.dirty && !(await saveDrafts()) && !later) return;
    setSaving(true);
    let fresh = data;
    try {
      fresh = await getHostelKyc();
      setData(() => fresh);
    } catch {
      // Offline: go by what is on screen.
    } finally {
      setSaving(false);
    }
    const step = fresh.steps.find((item) => item.key === key);
    if (!later && step?.required && !step.done) return setNeed(kycNeed(fresh, key));
    const next = nextOpenStep(fresh, key);
    goTo(next ? { key: next, kind: "step" } : { kind: "hub" });
  };

  /** Back from a step: autosave, then the hub. A step that cannot save asks once. */
  const leaveStep = async () => {
    const toHub = () => goTo({ kind: "hub" });
    if (blocked) return;
    if (!status.dirty) return toHub();
    if (await saveDrafts()) {
      await reload();
      return toHub();
    }
    openConfirm({
      cancelLabel: "Keep editing",
      confirmLabel: "Leave",
      destructive: true,
      message: "This change is not saved yet.",
      onConfirm: toHub,
      title: "Leave without saving?",
    });
  };

  // Swipe back and Android back step out of the flow one level at a time.
  usePreventRemove(mode.kind !== "hub" || blocked, ({ data }) => {
    if (blocked) return;
    if (mode.kind === "step") void leaveStep();
    else navigation.dispatch(data.action);
  });
  useUnloadGuard(status.dirty || blocked);

  if (kyc.loading) return <StepSkeleton subtitle="" title="Hostel KYC" total={6} />;
  if (kyc.error || !kyc.data || !kyc.data.steps.length) {
    return (
      <Screen header={<AppBar showBack title="Hostel KYC" />}>
        <ErrorState message={kyc.error ?? "Could not load KYC."} onRetry={kyc.reload} />
      </Screen>
    );
  }

  const data = kyc.data;

  const submit = () => openConfirm({
    cancelLabel: "Check again",
    confirmLabel: "Send",
    message: "Our team checks it within 24 hours.",
    onConfirm: async () => {
      try {
        await submitHostelKyc();
        await reload();
        void revalidateSession();
        goTo({ kind: "hub" });
        toastSuccess("KYC sent", "You can still edit it until it is checked.");
      } catch (error) {
        toastError("Not sent", readApiError(error));
      }
    },
    title: "Send your KYC?",
  });

  return (
    <KycDraftContext.Provider value={register}>
      {mode.kind === "step" ? (
        <StepScreen
          blocked={blocked}
          data={data}
          onBack={() => void leaveStep()}
          need={need}
          onNext={(later) => void leaveBy(data, mode.key, later)}
          onSaved={reload}
          onSigningChange={setSigning}
          saving={saving}
          signing={signing}
          stepKey={mode.key}
        />
      ) : (
        <HubScreen data={data} onOpen={(key) => goTo({ key, kind: "step" })} onSubmit={submit} />
      )}
    </KycDraftContext.Provider>
  );
}

/** Where a sent KYC stands: Sent → In review → Approved, or why it came back. */
function StatusTrack({ review }: { review: NonNullable<HostelKyc["review"]> }) {
  const { colors } = useAppTheme();
  const t = useKycText();
  if (review.status === "REJECTED") {
    return (
      <Card className="flex-row items-center gap-3 border border-destructive/30">
        <Glyph color={colors.destructive} name="alert-circle" size={24} />
        <View className="flex-1">
          <Text variant="label">{t("Sent back")}</Text>
          <Text variant="caption">{review.note ?? "Fix the steps marked below, then send again."}</Text>
        </View>
      </Card>
    );
  }
  if (review.status === "DRAFT") return null;
  const approved = review.status === "APPROVED";
  const marks = [
    { label: "Sent", state: "done" },
    { label: "In review", state: approved ? "done" : "here" },
    { label: "Approved", state: approved ? "done" : "later" },
  ] as const;
  return (
    <Card className="flex-row items-center">
      {marks.map((mark) => (
        <View className="flex-1 items-center gap-1" key={mark.label}>
          <Glyph
            color={mark.state === "later" ? colors.mutedForeground : colors.primary}
            name={mark.state === "done" ? "checkmark-circle" : mark.state === "here" ? "time" : "ellipse"}
            size={24}
            variant={mark.state === "done" ? "solid" : "line"}
          />
          <Text className={mark.state === "later" ? "" : "text-foreground"} variant="caption">{t(mark.label)}</Text>
        </View>
      ))}
    </Card>
  );
}

function StepIcon({ icon }: { icon: GlyphName }) {
  const { colors } = useAppTheme();
  return (
    <View className="h-10 w-10 items-center justify-center rounded-xl bg-brand-soft">
      <Glyph color={colors.primary} name={icon} size={20} />
    </View>
  );
}

/** A rejected document marks its step until it is added again. */
const sentBack = (data: HostelKyc, key: string) => key === "documents" && data.documents.some((doc) => doc.status === "REJECTED");

/** English or नेपाली, and a person to call: on the list and on every step. */
function KycActions() {
  const [lang, setLang] = useGuideLang();
  const call = useCallSupport();
  return (
    <View className="flex-row items-center gap-2">
      <Pressable
        accessibilityLabel={lang === "ne" ? "Read in English" : "नेपालीमा पढ्नुहोस्"}
        accessibilityRole="button"
        className="h-8 justify-center rounded-full border border-border px-3 active:opacity-70"
        hitSlop={8}
        onPress={() => setLang(lang === "ne" ? "en" : "ne")}
      >
        <Text variant="label">{lang === "ne" ? "English" : "नेपाली"}</Text>
      </Pressable>
      {call ? <IconButton label="Call us for help" name="call" onPress={call} size="sm" /> : null}
    </View>
  );
}

function HubScreen({ data, onOpen, onSubmit }: { data: HostelKyc; onOpen: (key: string) => void; onSubmit: () => void }) {
  const { colors } = useAppTheme();
  const t = useKycText();
  const review = data.review ?? null;
  const { done, left, next, percent, total } = kycProgress(data);
  const line =
    review?.status === "APPROVED" ? "Verified" : review?.status === "SUBMITTED" && !left ? "In review" : left ? stepsLeft(left) : review ? "Ready to send" : "All done";
  // One green button at a time: the next step, then Send. None while our team is looking.
  const footer = review?.canSubmit ? (
    <Button label={t("Send KYC")} onPress={onSubmit} />
  ) : next ? (
    <Button label={`${t("Continue")}: ${t(STEPS[next]?.title ?? next)}`} onPress={() => onOpen(next)} />
  ) : undefined;
  const chapters = kycPending(data) ? [{ steps: kycOrder(data), title: "" }] : kycChapters(data.steps);

  return (
    <Screen footer={footer} header={<AppBar actions={<KycActions />} showBack title="Hostel KYC" />} scroll>
      <View className="gap-6 pb-4 pt-1">
        <View className="flex-row items-center gap-4">
          <KycRing label={`${done}/${total}`} percent={percent} size={64} />
          <Text className="flex-1" variant="subtitle">{t(line)}</Text>
        </View>

        {review ? <StatusTrack review={review} /> : null}

        {chapters.map((chapter) => (
          <View className="gap-2" key={chapter.title}>
            {chapter.title ? <Text variant="label">{chapter.title}</Text> : null}
            <Card className="px-4" padding="p-0">
              {chapter.steps.map((step, at) => {
                const meta = STEPS[step.key];
                const back = sentBack(data, step.key);
                return (
                  <ListRow
                    className={at ? "border-t border-border" : ""}
                    key={step.key}
                    left={<StepIcon icon={meta?.icon ?? "ellipse"} />}
                    onPress={() => onOpen(step.key)}
                    right={
                      back ? (
                        <Text className="text-destructive" variant="caption">{t("Add again")}</Text>
                      ) : step.done ? (
                        <Glyph color={colors.primary} name="checkmark-circle" size={22} variant="solid" />
                      ) : undefined
                    }
                    title={t(meta?.title ?? step.key)}
                  />
                );
              })}
            </Card>
          </View>
        ))}

        {kycPending(data) ? <KycHelp /> : null}
        {review?.canSubmit ? <LeavePromiseCard /> : null}
      </View>
    </Screen>
  );
}

function StepScreen({
  blocked,
  data,
  need,
  onBack,
  onNext,
  onSaved,
  onSigningChange,
  saving,
  signing,
  stepKey,
}: {
  blocked: boolean;
  data: HostelKyc;
  /** What this step still wants, after a Next that could not move on. */
  need: string | null;
  onBack: () => void;
  onNext: (later: boolean) => void;
  onSaved: () => Promise<void> | void;
  onSigningChange: (active: boolean) => void;
  saving: boolean;
  signing: boolean;
  stepKey: string;
}) {
  const t = useKycText();
  const order = kycOrder(data);
  const at = Math.max(0, order.findIndex((step) => step.key === stepKey));
  const step = order[at];
  const meta = STEPS[stepKey];

  return (
    <Screen
      footer={
        <View className="gap-2">
          {need && !step?.done ? <Text accessibilityLiveRegion="polite" className="text-center text-destructive" variant="label">{t(need)}</Text> : null}
          <View className="flex-row gap-2">
            {step?.done ? null : <Button disabled={blocked} label={t("Do it later")} onPress={() => onNext(true)} variant="ghost" />}
            <View className="flex-1">
              <Button disabled={blocked && !saving} label={t("Next")} loading={saving} onPress={() => onNext(false)} />
            </View>
          </View>
        </View>
      }
      header={<AppBar actions={<KycActions />} onBack={onBack} showBack title={t(meta?.title ?? stepKey)} />}
      scroll
      scrollEnabled={!signing}
    >
      <View className="gap-5 pb-4 pt-1">
        <View className="gap-2">
          <View
            accessibilityLabel={`Step ${at + 1} of ${order.length}`}
            accessibilityRole="progressbar"
            className="flex-row gap-1"
          >
            {order.map((item, index) => (
              <View className={`h-1 flex-1 rounded-full ${index <= at ? "bg-primary" : "bg-muted"}`} key={item.key} />
            ))}
          </View>
          {meta?.hint ? <Text variant="caption">{meta.hint}</Text> : null}
        </View>
        <View pointerEvents={saving ? "none" : "auto"}>
          <StepBody data={data} onSaved={onSaved} onSigningChange={onSigningChange} stepKey={stepKey} />
        </View>
      </View>
    </Screen>
  );
}

function StepBody({
  data,
  onSaved,
  onSigningChange,
  stepKey,
}: {
  data: HostelKyc;
  onSaved: () => Promise<void> | void;
  onSigningChange: (active: boolean) => void;
  stepKey: string;
}) {
  switch (stepKey) {
    case "details":
      return <DetailsStep data={data} onSaved={onSaved} />;
    case "rates":
      return <RatesStep onSaved={onSaved} />;
    case "photos":
      return <PhotosStep min={data.minPhotos} onSaved={onSaved} />;
    case "documents":
      return <DocumentsStep data={data} onSaved={onSaved} />;
    case "payout":
      return <PayoutAccountPanel onSaved={() => void onSaved()} />;
    case "payments":
      return <KycPayments onSaved={onSaved} />;
    case "food":
      return <FoodStep onSaved={onSaved} />;
    case "rules":
      return <RulesStep onSaved={onSaved} saved={data.rules} />;
    case "facilities":
      return <FacilitiesStep onSaved={onSaved} saved={data.facilities} />;
    case "location":
      return <LocationStep onSaved={onSaved} />;
    case "rooms":
      return <KycRoomsStep onSaved={onSaved} />;
    case "opening":
      return <KycOpeningStep onSaved={onSaved} />;
    case "agreement":
      return <AgreementStep onSaved={onSaved} onSigningChange={onSigningChange} />;
    default:
      return null;
  }
}
