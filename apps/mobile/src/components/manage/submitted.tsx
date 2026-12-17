import { router } from "expo-router";
import { useCallback } from "react";

import { PersonAvatar } from "@/components/ui/avatar";
import { CardRow } from "@/components/ui/list-row";
import { useResource } from "@/hooks/use-resource";
import type { AdmissionForms } from "@/lib/admission-form-api";
import { adminQuery } from "@/lib/admin-queries";
import type { JoinRequests } from "@/lib/join-api";

/**
 * Just submitted, shared by the Residents tab and its own screen: forms from the
 * hostel's one QR, and join requests left from the old link, newest first.
 */
export type Submitted = {
  at: string;
  id: string;
  kind: "form" | "request";
  livesHere: boolean;
  name: string;
  phone: string;
  photo: string | null;
};

/** Everyone waiting: forms from the hostel's one QR, and join requests left from the old link. */
export function useSubmitted() {
  const formsQuery = adminQuery.admissionForms();
  const forms = useResource<AdmissionForms>(formsQuery.load, { cacheKey: formsQuery.key, topics: formsQuery.topics });
  const requestsQuery = adminQuery.joinRequests();
  const requests = useResource<JoinRequests>(requestsQuery.load, { cacheKey: requestsQuery.key, topics: requestsQuery.topics });
  const items: Submitted[] = [
    ...(forms.data?.forms ?? []).map((form) => ({
      at: form.submittedAt,
      id: form.id,
      kind: "form" as const,
      livesHere: Boolean(form.livesHere),
      name: `${form.firstName} ${form.lastName}`.trim(),
      phone: form.phone,
      photo: form.photo,
    })),
    ...(requests.data?.requests ?? [])
      .filter((request) => request.status === "PENDING")
      .map((request) => ({
        at: request.sentAt,
        id: request.id,
        kind: "request" as const,
        livesHere: true,
        name: request.fullName,
        phone: request.phone,
        photo: null,
      })),
  ].sort((left, right) => right.at.localeCompare(left.at));
  const refresh = useCallback(() => {
    forms.refresh();
    requests.refresh();
  }, [forms, requests]);

  return { error: forms.error ?? requests.error, items, loading: forms.loading || requests.loading, refresh, reload: forms.reload };
}

export function openCheck(item: Pick<Submitted, "id" | "kind">) {
  router.push({ params: { id: item.id, kind: item.kind }, pathname: "/manage/check" });
}

export function SubmittedRow({ item, time }: { item: Submitted; time: string }) {
  return (
    <CardRow
      left={<PersonAvatar image={item.photo} name={item.name} size="md" />}
      onPress={() => openCheck(item)}
      subtitle={[item.livesHere ? "Lives here" : "New", item.phone, time].filter(Boolean).join(" · ")}
      title={item.name}
      tone={item.livesHere ? undefined : "warning"}
    />
  );
}

