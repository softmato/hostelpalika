import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { View } from "react-native";

import { Rows, Section, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { PersonAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { ListRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { readableRole, type Role } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import {
  type AdminInvite,
  cancelPendingInvite,
  changeAdminRole,
  createAdmin,
  inviteAdmin,
  listAdminInvites,
  listPlatformAdmins,
  type PlatformAdmin,
  revokeAdmin,
} from "@/lib/platform-owner-api";
import type { ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/** Who can open the platform portal: invite, change role, take access away (web Settings › Platform admins). */

const SPEC: ShapeSpec = {
  fields: {
    email: {},
    name: { hint: "Optional." },
    phone: { hint: "Optional." },
    role: {
      options: [
        { label: "Moderator", value: "PLATFORM_MODERATOR" },
        { label: "Superadmin", value: "SUPERADMIN" },
      ],
    },
    access: {
      label: "How they get in",
      options: [
        { label: "Send an invite link", value: "invite" },
        { label: "Temporary password", value: "password" },
      ],
    },
  },
};

const BLANK = { access: "invite", email: "", name: "", phone: "", role: "PLATFORM_MODERATOR" };

export default function PlatformAdminsScreen() {
  const dates = useDates();
  const me = useAppSelector((state) => state.auth.account?.id);
  const admins = useResource(listPlatformAdmins, { cacheKey: "platform:admins" });
  const invites = useResource(listAdminInvites, { cacheKey: "platform:admins:invites" });
  const [open, setOpen] = useState<PlatformAdmin | null>(null);
  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState<{ email: string; value: string } | null>(null);

  const refresh = () => {
    admins.refresh();
    invites.refresh();
  };

  async function run(work: () => Promise<unknown>, done: string) {
    setOpen(null);
    try {
      await work();
      toastSuccess(done);
      refresh();
    } catch (error) {
      toastError("Not saved", readApiError(error));
    }
  }

  const withdraw = (invite: AdminInvite) =>
    openConfirm({
      confirmLabel: "Withdraw",
      destructive: true,
      message: `The link sent to ${invite.email} stops working.`,
      onConfirm: () => run(() => cancelPendingInvite(invite.id), "Invitation withdrawn"),
      title: "Withdraw this invitation?",
    });

  return (
    <Screen
      header={
        <AppBar actions={<Button icon="person-add" label="Add" onPress={() => setAdding(true)} size="sm" variant="ghost" />} showBack title="Platform admins" />
      }
      onRefresh={refresh}
      refreshing={admins.refreshing}
      scroll
    >
      {admins.loading ? (
        <SkeletonRows rows={5} />
      ) : admins.error ? (
        <ErrorState message={admins.error} onRetry={admins.reload} />
      ) : (
        <View className="gap-6 pt-2">
          <Rows>
            {(admins.data ?? []).map((row) => (
              <ListRow
                key={row.id}
                left={<PersonAvatar image={null} name={row.name} size="sm" />}
                onPress={() => setOpen(row)}
                subtitle={[readableRole(row.role as Role), row.lastLoginAt ? `seen ${dates.ago(row.lastLoginAt)}` : "never signed in"].join(" · ")}
                title={row.id === me ? `${row.name} (you)` : row.name}
                value={row.status === "ACTIVE" ? undefined : "Suspended"}
              />
            ))}
          </Rows>
          {invites.data?.length ? (
            <Section count={invites.data.length} title="Invited, not joined">
              <Rows>
                {invites.data.map((row) => (
                  <TintRow
                    icon="mail"
                    key={row.id}
                    onPress={() => withdraw(row)}
                    subtitle={`${readableRole(row.role as Role)} · ${row.expired ? "link expired" : `until ${dates.date(row.expiresAt)}`}`}
                    title={row.name || row.email}
                    tone={row.expired ? "danger" : "neutral"}
                  />
                ))}
              </Rows>
            </Section>
          ) : null}
        </View>
      )}

      <Sheet onClose={() => setOpen(null)} open={open !== null} title={open?.name ?? ""}>
        {open ? (
          <View className="gap-3 pb-2">
            <View>
              <FactRow label="Email" value={open.email} />
              <FactRow label="Phone" value={open.phone || "—"} />
              <FactRow label="Added" value={dates.date(open.createdAt)} />
            </View>
            {open.id === me ? null : (
              <View>
                <TintRow
                  icon="swap-horizontal"
                  onPress={() =>
                    void run(() => changeAdminRole(open.id, open.role === "SUPERADMIN" ? "PLATFORM_MODERATOR" : "SUPERADMIN"), "Role changed")
                  }
                  title={open.role === "SUPERADMIN" ? "Make moderator" : "Make superadmin"}
                />
                <TintRow
                  icon="ban"
                  onPress={() => {
                    const row = open;
                    setOpen(null);
                    openConfirm({
                      confirmLabel: "Revoke access",
                      destructive: true,
                      message: "They are signed out of the platform at once.",
                      onConfirm: () => run(() => revokeAdmin(row.id), "Access revoked"),
                      title: `Revoke ${row.name}'s access?`,
                    });
                  }}
                  title="Revoke access"
                  tone="danger"
                />
              </View>
            )}
          </View>
        ) : null}
      </Sheet>

      <Sheet onClose={() => setPassword(null)} open={password !== null} title="Temporary password">
        {password ? (
          <View className="gap-4 pb-2">
            <Text variant="muted">{`Emailed to ${password.email}. Shown only now.`}</Text>
            <Text className="font-amount text-xl font-bold" selectable>
              {password.value}
            </Text>
            <Button
              icon="copy"
              label="Copy"
              onPress={() => {
                void Clipboard.setStringAsync(password.value);
                toastSuccess("Password copied");
              }}
              variant="outline"
            />
          </View>
        ) : null}
      </Sheet>

      <RecordSheet
        onClose={() => setAdding(false)}
        onSave={async ({ access, email, name, phone, role }) => {
          const input = { email: String(email).trim(), name: name || undefined, phone: phone || undefined, role };
          if (access === "password") {
            setPassword({ email: input.email, value: (await createAdmin(input)).temporaryPassword });
          } else {
            const sent = await inviteAdmin(input);
            if (sent.delivered) toastSuccess("Invitation sent", input.email);
            else toastError("Invited, but the email did not go", sent.deliveryReason ?? undefined);
          }
          refresh();
        }}
        open={adding}
        record={BLANK}
        saveLabel="Add"
        spec={SPEC}
        title="Add an admin"
      />
    </Screen>
  );
}
