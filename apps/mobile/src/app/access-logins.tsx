import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { Input } from "@/components/ui/input";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyCard, EmptyState, ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { ROLE } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { type AccessLogin, createAccessLogin, listAccessLogins, revokeAccessLogin } from "@/lib/account-api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * A second username and password for this same account — an accountant for a
 * week, a parent for one evening. The web's `temporary-credentials-panel.tsx`.
 *
 * Owner-only on the server: someone signed in with one of these cannot make or
 * remove them, so they are told so instead of being shown buttons that fail.
 */
const EXPIRY = [
  { label: "4 hours", value: "4" },
  { label: "1 day", value: "24" },
  { label: "3 days", value: "72" },
  { label: "7 days", value: "168" },
  { label: "30 days", value: "720" },
] as const;

/** The server stores "never" as 9999-12-31. */
const neverExpires = (value: string) => new Date(value).getUTCFullYear() >= 9999;

export default function AccessLoginsScreen() {
  const account = useAppSelector((state) => state.auth.account);
  const isOwner = account?.role === ROLE.HOSTEL_ADMIN;
  const header = <AppBar showBack title={isOwner ? "Admin logins" : "Access logins"} />;

  if (!account || account.viaTemporaryCredential) {
    return (
      <Screen header={header}>
        <EmptyState
          description="Sign in with the account's own email to add or remove these."
          icon="lock-closed"
          title="Only the account owner"
        />
      </Screen>
    );
  }

  return <Logins header={header} isOwner={isOwner} />;
}

function Logins({ header, isOwner }: { header: React.ReactElement; isOwner: boolean }) {
  const dates = useDates();
  const logins = useResource(listAccessLogins, { cacheKey: "account:access-logins" });
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<{ password: string; username: string } | null>(null);
  const rows = logins.data?.credentials ?? [];
  const active = rows.filter((row) => row.status === "ACTIVE").length;
  const full = logins.data ? active >= logins.data.limit : false;

  const revoke = (row: AccessLogin) =>
    openConfirm({
      confirmLabel: "Revoke",
      destructive: true,
      message: "Anyone signed in with it is signed out at once.",
      onConfirm: async () => {
        try {
          await revokeAccessLogin(row.id);
          toastSuccess(`${row.username} revoked`);
          logins.refresh();
        } catch (error) {
          toastError("Could not revoke it", readApiError(error));
        }
      },
      title: `Revoke ${row.username}?`,
    });

  return (
    <Screen
      footer={
        logins.data ? (
          <Button
            disabled={full}
            label={full ? `Limit of ${logins.data.limit} reached` : "New login"}
            onPress={() => setAdding(true)}
          />
        ) : null
      }
      header={header}
      onRefresh={logins.refresh}
      refreshing={logins.refreshing}
      scroll
    >
      <View className="gap-4 pt-1">
        {logins.loading ? (
          <SkeletonRows rows={3} />
        ) : logins.error || !logins.data ? (
          <ErrorState message={logins.error ?? "Logins could not be loaded."} onRetry={logins.reload} />
        ) : rows.length === 0 ? (
          <EmptyCard
            description="Let someone into this account with their own username, for as long as you choose."
            title="No logins yet"
          />
        ) : (
          <Card padding="px-4 py-1">
            {rows.map((row, index) => (
              <View key={row.id}>
                {index > 0 ? <RowDivider inset /> : null}
                <ListRow
                  icon="key"
                  right={
                    row.status === "ACTIVE" ? (
                      <Button label="Revoke" onPress={() => revoke(row)} size="sm" variant="outline" />
                    ) : (
                      <Badge label={row.status === "REVOKED" ? "Revoked" : "Expired"} tone="neutral" />
                    )
                  }
                  subtitle={[
                    row.label,
                    neverExpires(row.expiresAt) ? "Never expires" : `Until ${dates.dateTime(row.expiresAt)}`,
                    row.lastUsedAt ? `Used ${dates.ago(row.lastUsedAt)}` : "Not used yet",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  title={row.username}
                />
              </View>
            ))}
          </Card>
        )}
      </View>

      <NewLogin
        isOwner={isOwner}
        onClose={() => setAdding(false)}
        onIssued={(login) => {
          setAdding(false);
          setIssued(login);
          logins.refresh();
        }}
        open={adding}
      />

      <Sheet
        footer={
          <Button
            label="Copy both"
            onPress={() => {
              if (!issued) return;
              void Clipboard.setStringAsync(`Login: ${issued.username}\nPassword: ${issued.password}`).then(() =>
                toastSuccess("Copied"),
              );
            }}
          />
        }
        onClose={() => setIssued(null)}
        open={issued !== null}
        title="Login ready"
      >
        <View className="gap-3 pb-2">
          <Text variant="muted">The password is shown only now.</Text>
          <Input editable={false} label="Sign in with" value={issued?.username ?? ""} />
          <Input editable={false} label="Password" value={issued?.password ?? ""} />
        </View>
      </Sheet>
    </Screen>
  );
}

function NewLogin({
  isOwner,
  onClose,
  onIssued,
  open,
}: {
  isOwner: boolean;
  onClose: () => void;
  onIssued: (login: { password: string; username: string }) => void;
  open: boolean;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [hours, setHours] = useState("24");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (username.trim().length < 4) return setError("Four letters or more.");
    if (password && password.length < 8) return setError("The password needs 8 characters or more.");

    setError(null);
    setBusy(true);
    try {
      const result = await createAccessLogin({
        expiresInHours: Number(hours),
        label: note.trim() || undefined,
        password: password || undefined,
        username: username.trim().toLowerCase(),
      });

      setUsername("");
      setPassword("");
      setNote("");
      onIssued({ password: result.password, username: result.credential.username });
    } catch (caught) {
      setError(readApiError(caught, "Could not make the login."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      footer={<Button label="Create login" loading={busy} onPress={() => void save()} />}
      onClose={onClose}
      open={open}
      title="New login"
    >
      <View className="gap-4 pb-2">
        <Input
          autoCapitalize="none"
          autoCorrect={false}
          error={error}
          label="Username or email"
          onChangeText={setUsername}
          placeholder="e.g. accountant"
          value={username}
        />
        <Input
          autoCapitalize="none"
          autoCorrect={false}
          hint="Leave empty and we make one"
          label="Password"
          onChangeText={setPassword}
          value={password}
        />
        <ChoiceChips
          columns={3}
          label="Works for"
          onToggle={setHours}
          options={isOwner ? [...EXPIRY, { label: "Always", value: "0" }] : EXPIRY}
          value={hours}
        />
        <Input label="Who is it for? (optional)" maxLength={80} onChangeText={setNote} value={note} />
      </View>
    </Sheet>
  );
}
