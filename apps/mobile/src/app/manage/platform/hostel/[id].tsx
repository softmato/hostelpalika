import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Image } from "expo-image";
import { Linking, Pressable, ScrollView, View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Chip, FactRow } from "@/components/ui/layout";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { usePlatformOwner } from "@/hooks/use-platform-owner";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openAssetViewer } from "@/lib/asset-viewer";
import { openConfirm } from "@/lib/confirm";
import { eraseHostel } from "@/lib/platform-owner-api";
import { formatMoney } from "@/lib/format";
import {
  getPlatformHostel,
  getPlatformHostelBilling,
  type HostelAction,
  hostelActions,
  hostelStatusTone,
  liftHostelSuspension,
  listCatalogPlans,
  rechargeHostelPlan,
  runHostelAction,
  sendOwnerInvite,
  statusLabel,
  suspendHostel,
} from "@/lib/platform-admin-api";
import { invalidateQuery } from "@/lib/query-cache";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * One hostel, as the web's review page has it: stage and the decision moves at
 * the top (web `actionsForHostel`), the photos and KYC papers to judge by (tap
 * to open), plan and owner, the facts, then the rarer moves — recharge the
 * plan, resend the owner's invite, suspend, archive — as rows at the foot.
 */

const MONTHS = [1, 3, 6, 12] as const;

/** Web `REQUIRED_DOCUMENTS`. */
const DOCUMENTS = ["Ownership proof", "Hostel registration / licence", "Owner citizenship", "Tax / PAN certificate"];

const ACTIONS: Record<HostelAction, { label: string; past: string; reason?: string; variant: "danger" | "outline" | "primary" }> = {
  approve: { label: "Approve", past: "Approved", variant: "primary" },
  archive: { label: "Archive", past: "Archived", reason: "Why it leaves the site. Erased after 60 days.", variant: "danger" },
  publish: { label: "Publish", past: "Published", variant: "primary" },
  reject: { label: "Reject", past: "Rejected", reason: "The owner reads this in their email.", variant: "outline" },
  "request-documents": { label: "Ask for papers", past: "Papers asked for", variant: "outline" },
  restore: { label: "Restore", past: "Restored", variant: "primary" },
  unpublish: { label: "Unpublish", past: "Unpublished", reason: "The owner reads this in their email.", variant: "outline" },
};

export default function PlatformHostelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const dates = useDates();
  const isOwner = usePlatformOwner();
  const loadDetail = useCallback(() => getPlatformHostel(id), [id]);
  const loadBilling = useCallback(() => getPlatformHostelBilling(id), [id]);
  const detail = useResource(loadDetail, { cacheKey: `platform:hostel:${id}` });
  const billing = useResource(loadBilling, { cacheKey: `platform:hostel:${id}:billing` });
  const [reasonFor, setReasonFor] = useState<HostelAction | null>(null);
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [recharging, setRecharging] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [typedName, setTypedName] = useState("");
  const [planId, setPlanId] = useState("");
  const [months, setMonths] = useState<number>(1);
  const plans = useResource(listCatalogPlans, { cacheKey: "platform:plan-catalogue" });

  const data = detail.data;
  const hostel = data?.hostel;

  const done = (message: string) => {
    toastSuccess(message);
    invalidateQuery("platform:hostels");
    invalidateQuery("platform:hostels:archived");
    invalidateQuery("platform:dashboard");
    detail.refresh();
    billing.refresh();
  };

  async function run(action: HostelAction, body?: Record<string, unknown>) {
    setBusy(true);
    try {
      await runHostelAction(id, action, body);
      setReasonFor(null);
      setAsking(false);
      done(ACTIONS[action].past);
    } catch (error) {
      toastError(`${ACTIONS[action].label} failed`, readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  function start(action: HostelAction) {
    if (action === "request-documents") {
      setAsked([]);
      setReason("");
      setAsking(true);
    } else if (ACTIONS[action].reason) {
      setReason("");
      setReasonFor(action);
    } else {
      openConfirm({
        confirmLabel: ACTIONS[action].label,
        message:
          action === "approve"
            ? "The owner is told by email. A public hostel gets its portal once the plan is paid."
            : action === "publish"
              ? "It shows in public search from now."
              : "It comes back to the queue as it was.",
        onConfirm: () => run(action),
        title: `${ACTIONS[action].label} ${hostel?.name ?? "this hostel"}?`,
      });
    }
  }

  function toggleSuspension() {
    if (!hostel) return;
    const lifting = Boolean(hostel.suspension);
    openConfirm({
      confirmLabel: lifting ? "Lift it" : "Suspend",
      destructive: !lifting,
      message: lifting
        ? "Every portal of this hostel opens again now."
        : "The owner gets 3 days' notice and the plan invoice, then every portal of this hostel is blocked until the plan is paid.",
      onConfirm: async () => {
        try {
          await (lifting ? liftHostelSuspension(id) : suspendHostel(id));
          done(lifting ? "Suspension lifted" : "Suspension started");
        } catch (error) {
          toastError(lifting ? "Not lifted" : "Not suspended", readApiError(error));
        }
      },
      title: lifting ? "Lift the suspension?" : `Suspend ${hostel.name}?`,
    });
  }

  async function recharge() {
    const chosen = planId || billingPlanId();
    if (!chosen) return;
    setBusy(true);
    try {
      const result = await rechargeHostelPlan(id, chosen, months);
      setRecharging(false);
      done(`${result.planName} till ${dates.date(result.currentPeriodEnd)}`);
    } catch (error) {
      toastError("Not recharged", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  function billingPlanId() {
    const name = billing.data?.plan?.planName;
    return (plans.data ?? []).find((item) => item.name === name)?.id ?? plans.data?.[0]?.id ?? "";
  }

  function resendInvite() {
    openConfirm({
      confirmLabel: "Send",
      message: "The owner gets a fresh sign-in link by email.",
      onConfirm: async () => {
        try {
          await sendOwnerInvite(id);
          toastSuccess("Invite sent");
        } catch (error) {
          toastError("Invite not sent", readApiError(error));
        }
      },
      title: "Send the owner's invite again?",
    });
  }

  async function erase() {
    setBusy(true);
    try {
      const gone = await eraseHostel(id);
      setErasing(false);
      invalidateQuery("platform:hostels");
      toastSuccess("Hostel erased", `${gone.documentsDeleted} records, ${gone.objectsDeleted} files`);
      router.back();
    } catch (error) {
      toastError("Not erased", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  const header = <AppBar showBack subtitle={hostel?.location.area} title={hostel?.name ?? "Hostel"} />;

  if (detail.loading) {
    return (
      <Screen header={header} scroll>
        <View className="gap-4">
          <SkeletonCard rows={3} />
          <SkeletonCard rows={5} />
        </View>
      </Screen>
    );
  }

  if (detail.error || !data || !hostel) {
    return (
      <Screen header={header}>
        <ErrorState message={detail.error ?? "This hostel could not be loaded."} onRetry={detail.reload} />
      </Screen>
    );
  }

  const plan = billing.data?.plan;
  const actions = hostelActions(hostel).filter((action) => action !== "archive" && (isOwner || action !== "restore"));
  const live = hostel.status === "APPROVED" || hostel.status === "PUBLISHED";
  const chosenPlan = planId || billingPlanId();
  const chosenPrice = (plans.data ?? []).find((item) => item.id === chosenPlan)?.monthly ?? 0;
  const owner = data.owner ?? data.applicant;
  const application = data.application;

  return (
    <Screen header={header} onRefresh={detail.refresh} refreshing={detail.refreshing} scroll>
      <View className="gap-5">
        <Card className="gap-3">
          <View className="flex-row flex-wrap gap-2">
            <Badge label={statusLabel(hostel.status)} tone={hostelStatusTone(hostel.status)} />
            <Badge
              label={`KYC ${statusLabel(hostel.kyc?.status ?? hostel.verificationStatus)}`}
              tone={hostel.verificationStatus === "VERIFIED" || hostel.kyc?.status === "APPROVED" ? "success" : "warning"}
            />
            {hostel.isArchived ? <Badge label="Archived" tone="neutral" /> : null}
            {hostel.isDemoData ? <Badge label="Demo" tone="neutral" /> : null}
          </View>
          {hostel.suspension ? (
            <View className="rounded-xl bg-destructive-soft px-3 py-2">
              <Text className="text-sm text-destructive">
                {hostel.suspension.stage === "SUSPENDED"
                  ? `Suspended since ${dates.date(hostel.suspension.graceEndsAt)} — unpaid plan.`
                  : `Notice running — blocked on ${dates.dateTime(hostel.suspension.graceEndsAt)} unless the plan is paid.`}
              </Text>
            </View>
          ) : null}
          {hostel.isArchived ? (
            <Text variant="muted">
              {[hostel.archiveReason, hostel.purgeScheduledAt ? `Erased on ${dates.date(hostel.purgeScheduledAt)}` : null].filter(Boolean).join(" · ")}
            </Text>
          ) : null}
          {application?.rejectionReason ? <FactRow label="Rejected for" value={application.rejectionReason} /> : null}
          {application?.infoRequestNote ? <FactRow label="Asked for" value={application.infoRequestNote} /> : null}

          {actions.length ? (
            <View className="flex-row flex-wrap gap-2 pt-1">
              {actions.map((action, index) => (
                <View className={index === 0 ? "w-full" : "min-w-[46%] flex-1"} key={action}>
                  <Button disabled={busy} label={ACTIONS[action].label} onPress={() => start(action)} variant={ACTIONS[action].variant} />
                </View>
              ))}
            </View>
          ) : null}
        </Card>

        {hostel.photos.length ? (
          <View>
            <SectionHeader title={`Photos · ${hostel.photos.length}`} />
            <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
              {hostel.photos.map((photo, index) =>
                photo.url ? (
                  <Pressable
                    accessibilityLabel={`Photo ${index + 1}`}
                    accessibilityRole="imagebutton"
                    key={`${photo.url}-${index}`}
                    onPress={() => openAssetViewer(hostel.photos.map((item, at) => ({ title: `Photo ${at + 1}`, url: item.url })), index)}
                  >
                    <Image contentFit="cover" source={{ uri: photo.url }} style={{ borderRadius: 14, height: 96, width: 128 }} />
                  </Pressable>
                ) : null,
              )}
            </ScrollView>
          </View>
        ) : null}

        <View>
          <SectionHeader title="Plan" />
          <Card>
            {billing.loading ? (
              <SkeletonCard rows={2} />
            ) : plan ? (
              <>
                <FactRow label="Plan" value={[plan.planName, plan.cycleLabel].filter(Boolean).join(" · ") || "—"} />
                {plan.status ? <FactRow label="Status" value={statusLabel(plan.status)} /> : null}
                <FactRow label="Paid" value={formatMoney(plan.amountPaid)} />
                <FactRow label="Due" value={plan.amountDue > 0 ? formatMoney(plan.amountDue) : "Nothing due"} />
              </>
            ) : (
              <Text variant="muted">{billing.error ?? "No plan chosen yet."}</Text>
            )}
          </Card>
        </View>

        {owner ? (
          <View>
            <SectionHeader title={data.owner ? "Owner" : "Applicant"} />
            <Card padding="px-4 py-1">
              <ListRow icon="person" subtitle={owner.registeredAt ? `Joined ${dates.date(owner.registeredAt)}` : undefined} title={owner.name || "—"} />
              {owner.phone ? (
                <>
                  <RowDivider />
                  <ListRow icon="call" onPress={() => void Linking.openURL(`tel:${owner.phone}`)} title={owner.phone} />
                </>
              ) : null}
              {owner.email ? (
                <>
                  <RowDivider />
                  <ListRow icon="mail" onPress={() => void Linking.openURL(`mailto:${owner.email}`)} title={owner.email} />
                </>
              ) : null}
            </Card>
          </View>
        ) : null}

        <View>
          <SectionHeader title={`Papers · ${data.documents.length}`} />
          {data.documents.length === 0 ? (
            <Card>
              <Text variant="muted">No papers uploaded.</Text>
            </Card>
          ) : (
            <Card padding="px-4 py-1">
              {data.documents.map((doc, index) => (
                <View key={doc.id}>
                  {index > 0 ? <RowDivider /> : null}
                  <ListRow
                    icon="document-text"
                    onPress={() =>
                      openAssetViewer(
                        data.documents.map((item) =>
                          item.fileAssetId ? { assetId: item.fileAssetId, title: item.documentType } : { title: item.documentType, url: item.fileUrl },
                        ),
                        index,
                      )
                    }
                    right={<Badge label={statusLabel(doc.status)} tone={doc.status === "APPROVED" ? "success" : doc.status === "REJECTED" ? "danger" : "warning"} />}
                    subtitle={doc.rejectionReason || (doc.createdAt ? dates.date(doc.createdAt) : undefined)}
                    title={doc.documentType}
                  />
                </View>
              ))}
            </Card>
          )}
        </View>

        <View>
          <SectionHeader title="Hostel" />
          <Card>
            {hostel.hostelCode ? <FactRow label="Code" value={hostel.hostelCode} /> : null}
            <FactRow label="Type" value={statusLabel(hostel.hostelType)} />
            <FactRow label="Address" value={[hostel.location.address, hostel.location.area, hostel.location.city].filter(Boolean).join(", ") || "—"} />
            {hostel.capacitySummary?.totalBeds ? (
              <FactRow label="Beds" value={`${hostel.capacitySummary.totalBeds} · ${hostel.capacitySummary.vacantBeds ?? 0} free`} />
            ) : null}
            {hostel.pricing?.monthlyRentMin ? (
              <FactRow label="Rent" value={`${formatMoney(hostel.pricing.monthlyRentMin)} – ${formatMoney(hostel.pricing.monthlyRentMax ?? hostel.pricing.monthlyRentMin)}`} />
            ) : null}
            {hostel.panNumber ? <FactRow label="PAN / VAT" value={hostel.panNumber} /> : null}
            {hostel.branchOf ? <FactRow label="Branch of" value={hostel.branchOf.name} /> : null}
            {application?.submittedAt ? <FactRow label="Submitted" value={dates.date(application.submittedAt)} /> : null}
            {hostel.createdAt ? <FactRow label="Registered" value={dates.date(hostel.createdAt)} /> : null}
          </Card>
        </View>

        {hostel.portals?.length ? (
          <View>
            <SectionHeader title="Logins" />
            <Card>
              {hostel.portals.map((portal) => (
                <FactRow
                  key={portal.role}
                  label={statusLabel(portal.role)}
                  value={portal.accounts === 0 ? "No login" : `${portal.opened}/${portal.accounts} opened`}
                />
              ))}
            </Card>
          </View>
        ) : null}

        {isOwner && !hostel.isArchived ? (
          <View>
            <SectionHeader title="Manage" />
            <Card padding="px-4 py-1">
              {live ? (
                <>
                  <ListRow icon="receipt" onPress={() => setRecharging(true)} subtitle="Record a paid plan; lifts any suspension" title="Recharge plan" />
                  <RowDivider />
                </>
              ) : null}
              {owner?.email ? (
                <>
                  <ListRow icon="mail" onPress={resendInvite} subtitle="A fresh sign-in link by email" title="Resend owner invite" />
                  <RowDivider />
                </>
              ) : null}
              {live || hostel.suspension ? (
                <>
                  <ListRow
                    icon={hostel.suspension ? "lock-open" : "lock-closed"}
                    onPress={toggleSuspension}
                    subtitle={hostel.suspension ? "Open every portal again" : "3 days' notice, then portals blocked till paid"}
                    title={hostel.suspension ? "Lift suspension" : "Suspend for unpaid plan"}
                  />
                  <RowDivider />
                </>
              ) : null}
              <ListRow icon="trash" onPress={() => start("archive")} subtitle="Off the site; erased after 60 days" title="Archive" />
            </Card>
          </View>
        ) : null}

        {isOwner && hostel.isArchived ? <Button icon="trash" label="Erase for good" onPress={() => setErasing(true)} variant="danger" /> : null}

        {hostel.status === "PUBLISHED" ? (
          <Button icon="open" label="See the public page" onPress={() => router.push(`/hostel/${hostel.slug}` as never)} variant="ghost" />
        ) : null}
      </View>

      <Sheet
        footer={<Button disabled={busy || typedName.trim() !== hostel.name.trim()} label="Erase for good" loading={busy} onPress={() => void erase()} variant="danger" />}
        onClose={() => {
          setErasing(false);
          setTypedName("");
        }}
        open={erasing}
        title={`Erase ${hostel.name}?`}
      >
        <View className="gap-3">
          <Text variant="muted">Every resident, bill, photo and paper goes with it. Nothing brings it back.</Text>
          <Input autoCorrect={false} label={`Type ${hostel.name} to confirm`} onChangeText={setTypedName} value={typedName} />
        </View>
      </Sheet>

      <Sheet
        footer={
          <Button
            disabled={busy || reason.trim().length < 3}
            label={reasonFor ? ACTIONS[reasonFor].label : "Save"}
            loading={busy}
            onPress={() => reasonFor && void run(reasonFor, { reason: reason.trim() })}
            variant={reasonFor === "archive" ? "danger" : "primary"}
          />
        }
        onClose={() => setReasonFor(null)}
        open={reasonFor !== null}
        title={reasonFor ? `${ACTIONS[reasonFor].label} ${hostel.name}` : ""}
      >
        <View className="gap-3">
          <Text variant="muted">{reasonFor ? ACTIONS[reasonFor].reason : ""}</Text>
          <Input label="Reason" maxLength={1000} multiline onChangeText={setReason} placeholder="At least 3 letters" value={reason} />
        </View>
      </Sheet>

      <Sheet
        footer={
          <Button
            disabled={busy || asked.length === 0}
            label={`Ask for ${asked.length || ""} ${asked.length === 1 ? "paper" : "papers"}`.replace("  ", " ")}
            loading={busy}
            onPress={() =>
              void run("request-documents", {
                documents: asked.map((documentType) => ({ documentType })),
                note: reason.trim() || undefined,
              })
            }
          />
        }
        onClose={() => setAsking(false)}
        open={asking}
        title="Ask for papers"
      >
        <View className="gap-4">
          <View className="flex-row flex-wrap gap-2">
            {DOCUMENTS.map((name) => (
              <Chip
                key={name}
                label={name}
                onPress={() => setAsked((current) => (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]))}
                tone={asked.includes(name) ? "brand" : "neutral"}
              />
            ))}
          </View>
          <Input label="Note to the owner" maxLength={1000} multiline onChangeText={setReason} placeholder="Optional" value={reason} />
        </View>
      </Sheet>
      <Sheet
        footer={
          <Button
            disabled={busy || !chosenPlan}
            label={chosenPrice ? `Recharge · ${formatMoney(chosenPrice * months)}` : "Recharge"}
            loading={busy}
            onPress={() => void recharge()}
          />
        }
        onClose={() => setRecharging(false)}
        open={recharging}
        title={`Recharge ${hostel.name}`}
      >
        <View className="gap-4">
          <Text variant="muted">Only after the money has arrived. The owner is told, and any suspension lifts.</Text>
          {plans.loading ? (
            <SkeletonCard rows={2} />
          ) : (plans.data ?? []).length === 0 ? (
            <Text variant="muted">{plans.error ?? "No plans are configured to recharge with."}</Text>
          ) : (
            <View className="flex-row flex-wrap gap-2">
              {(plans.data ?? []).map((item) => (
                <Chip key={item.id} label={`${item.name} · ${formatMoney(item.monthly)}/mo`} onPress={() => setPlanId(item.id)} tone={chosenPlan === item.id ? "brand" : "neutral"} />
              ))}
            </View>
          )}
          <View className="flex-row flex-wrap gap-2">
            {MONTHS.map((count) => (
              <Chip key={count} label={`${count} ${count === 1 ? "month" : "months"}`} onPress={() => setMonths(count)} tone={months === count ? "brand" : "neutral"} />
            ))}
          </View>
        </View>
      </Sheet>
    </Screen>
  );
}
