"use client";

import { formatHostelDateTime } from "@hostel/shared/calendar/bs";

import { Copy, KeyRound, ShieldAlert } from "@/components/icons";
import { useSiteConfig } from "@/components/site-config-provider";
import Link from "next/link";
import { memo, useCallback, useState, type FormEvent } from "react";

import {
  EmptyState,
  Input,
  LoadingRows,
  Panel,
  Select,
} from "@/app/_components/shared-ui";
import { field } from "@/app/_components/portal-shared";
import { browserApi } from "@/lib/browser-api";
import { cn } from "@/lib/utils";
import { usePortalResource } from "@/lib/portal-query";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { useConfirm } from "@/app/_components/confirm-dialog";
import type { SupportSession } from "@/stores/session-store";

const ENDPOINT = "/api/v1/users/temporary-credentials";
const SESSION_ENDPOINT = "/api/v1/auth/me";

type TemporaryCredential = {
  createdAt: string | null;
  expiresAt: string;
  id: string;
  label: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  useCount: number;
  username: string;
};

type CredentialList = { credentials: TemporaryCredential[]; limit: number };

/**
 * Only the one field this panel needs from `/auth/me`: whether the current
 * session was opened with a temporary credential rather than the account's own
 * password.
 */
type SessionSummary = { user: { supportSession?: SupportSession | null; viaTemporaryCredential?: boolean } };

type IssuedCredential = { password: string; username: string };

/**
 * Tailwind needs the class names whole, so each portal's accent is spelled out
 * rather than interpolated from a role string.
 */
const TONE_CLASSES = {
  admin: {
    button:
      "bg-role-admin focus-visible:outline-role-admin hover:opacity-90 disabled:opacity-60",
    soft: "border-role-admin/25 bg-role-admin/5",
  },
  resident: {
    button:
      "bg-role-resident focus-visible:outline-role-resident hover:opacity-90 disabled:opacity-60",
    soft: "border-role-resident/25 bg-role-resident/5",
  },
} as const;

const EXPIRY_OPTIONS = [
  { hours: 4, label: "4 hours" },
  { hours: 24, label: "1 day" },
  { hours: 24 * 3, label: "3 days" },
  { hours: 24 * 7, label: "7 days" },
  { hours: 24 * 30, label: "30 days" },
];

/** Hostel admin only: `expiresInHours: 0` is a permanent extra admin login (see the validation). */
const NEVER_OPTION = { hours: 0, label: "Never (permanent)" };

/** The server stores "never" as 9999-12-31. */
function neverExpires(value: string) {
  return new Date(value).getUTCFullYear() >= 9999;
}

const STATUS_LABELS: Record<TemporaryCredential["status"], string> = {
  ACTIVE: "Active",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
};

/** A 16-character random password, the same strength the server generates. */
function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

const STATUS_STYLES: Record<TemporaryCredential["status"], string> = {
  ACTIVE: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  EXPIRED: "bg-muted text-muted-foreground",
  REVOKED: "bg-muted text-muted-foreground",
};

function formatMoment(value: string | null) {
  return value ? formatHostelDateTime(value) : "—";
}

/** One-shot clipboard copy that says so, since the password is never shown again. */
function CopyButton({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(() => {
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      // Clipboard access can be denied; the value is on screen either way.
      .catch(() => setCopied(false));
  }, [value]);

  return (
    <button
      className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-semibold text-foreground transition hover:bg-muted"
      onClick={copy}
      type="button"
    >
      <Copy aria-hidden="true" className="size-3" />
      {copied ? "Copied" : `Copy ${label}`}
    </button>
  );
}

/**
 * Settings panel for issuing a second, expiring username + password that opens
 * **this same account** — the hand-off credential a hostel owner gives an
 * accountant for a week, or a resident gives a parent for one evening.
 *
 * Identical in both portals because the thing it manages is the account, not
 * the portal; only the accent colour differs.
 */
export const TemporaryCredentialsPanel = memo(function TemporaryCredentialsPanel({
  tone,
}: {
  tone: "admin" | "resident";
}) {
  const { siteName } = useSiteConfig().identity;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<IssuedCredential | null>(null);
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const { confirm, confirmDialog } = useConfirm();
  const styles = TONE_CLASSES[tone];
  const workspaceHref = useWorkspaceHref();
  const isAdmin = tone === "admin";
  const title = isAdmin ? "Admin logins" : "Temporary access logins";
  const expiryOptions = isAdmin ? [...EXPIRY_OPTIONS, NEVER_OPTION] : EXPIRY_OPTIONS;

  /*
   * The whole panel is owner-only, so it asks the session what it is before
   * asking for the list. The signal is the session's own flag rather than the
   * text of the 403 the list would answer with: the guard's wording is free to
   * change, and a panel that reads prose to decide what to render breaks
   * silently when it does.
   */
  const session = usePortalResource<SessionSummary>(SESSION_ENDPOINT, {
    errorMessage: "Could not confirm which login you are using.",
  });
  const isSupport = Boolean(session.data?.user.supportSession);
  const borrowedSession = isSupport || session.data?.user.viaTemporaryCredential === true;

  // Idle while the session is still resolving, and never asked for at all on a
  // borrowed login — that request could only 403, and it would light up the
  // panel's error state on the way to a screen that explains itself. A session
  // lookup that *failed* still asks: the API is the authority on who may read
  // this, so its answer is the one worth rendering.
  const resource = usePortalResource<CredentialList>(
    session.state !== "loading" && !borrowedSession ? ENDPOINT : null,
    { errorMessage: "Could not load temporary logins." },
  );

  const credentials = resource.data?.credentials ?? [];
  const limit = resource.data?.limit ?? 5;
  const activeCount = credentials.filter(
    (credential) => credential.status === "ACTIVE",
  ).length;

  const create = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      // `currentTarget` is null by the time the await resolves, so the form is
      // read — and reset — while the event is still live.
      const form = event.currentTarget;
      const data = new FormData(form);

      event.preventDefault();
      setBusy(true);
      setMessage("");
      setIssued(null);

      try {
        const result = await browserApi<{
          credential: TemporaryCredential;
          password: string;
        }>(ENDPOINT, {
          body: JSON.stringify({
            expiresInHours: Number(field(data, "expiresInHours")),
            label: field(data, "label") || undefined,
            password: password || undefined,
            username: loginName,
          }),
          method: "POST",
        });

        setIssued({
          password: result.password,
          username: result.credential.username,
        });
        form.reset();
        setLoginName("");
        setPassword("");
        await resource.refreshAsync();
      } catch (error) {
        setMessage(
          error instanceof Error ? error.message : "Could not create a temporary login.",
        );
      } finally {
        setBusy(false);
      }
    },
    [loginName, password, resource],
  );

  const revoke = useCallback(
    async (credential: TemporaryCredential) => {
      const confirmed = await confirm({
        actionLabel: "Revoke",
        description: "Anyone signed in with it is signed out immediately.",
        title: `Revoke "${credential.username}"?`,
        tone: "destructive",
      });
      if (!confirmed) {
        return;
      }

      setBusy(true);
      setMessage("");

      try {
        await browserApi(`${ENDPOINT}/${credential.id}`, { method: "DELETE" });
        setMessage(`"${credential.username}" was revoked.`);
        // A revoked credential's password can never be shown again, so a
        // still-visible hand-off box for it would be misleading.
        setIssued((current) =>
          current?.username === credential.username ? null : current,
        );
        await resource.refreshAsync();
      } catch (error) {
        setMessage(
          error instanceof Error ? error.message : "Could not revoke this login.",
        );
      } finally {
        setBusy(false);
      }
    },
    [confirm, resource],
  );

  /*
   * Both early exits sit below every hook: `borrowedSession` flips once the
   * session resolves, and a return placed above the callbacks would change the
   * hook order between those two renders.
   */
  if (session.state === "loading") {
    return (
      <Panel title={title}>
        <LoadingRows />
      </Panel>
    );
  }

  /*
   * The panel is owner-only, and the API says so with a 403. Rather than render
   * a form every button of which would fail, it explains why it is closed — a
   * borrower who did not realise which login they used otherwise reads this as
   * a broken page.
   */
  if (borrowedSession) {
    return (
      <Panel title={title}>
        <div className={cn("flex items-start gap-2 rounded-lg border p-3", styles.soft)}>
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p className="text-sm text-muted-foreground">
            {isSupport
              ? "These belong to the hostel owner's own account."
              : "You are signed in with a temporary access login. Sign in with the account's own email and password to create or revoke these."}
          </p>
        </div>
      </Panel>
    );
  }

  const isEmailName = loginName.includes("@");

  return (
    <Panel
      action={
        <span className="rounded-full bg-muted px-2.5 py-1 text-[12px] font-semibold tabular-nums text-muted-foreground">
          {activeCount} of {limit} active
        </span>
      }
      title={title}
    >
      {confirmDialog}
      <div className="grid gap-5">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {isAdmin ? (
            <span>
              Full admin access with its own login — for a few hours, or permanently. Revoke it any time.
              Need fewer permissions?{" "}
              <Link className="font-semibold text-primary hover:underline" href={workspaceHref("/hostel-admin/wardens")}>
                Add a warden
              </Link>
              .
            </span>
          ) : (
            <span>
              Let someone into this account for a while with their own username and password.
              It expires on its own and you can revoke it any time.
            </span>
          )}
        </p>

        {message ? (
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{message}</div>
        ) : null}

        {issued ? (
          <div className={cn("grid gap-3 rounded-xl border p-4", styles.soft)}>
            <p className="text-[13px] font-semibold text-foreground">
              Login created. Copy the password now — it is not shown again.
            </p>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {[
                ["Sign in with", issued.username, "login"],
                ["Password", issued.password, "password"],
              ].map(([term, value, copyLabel]) => (
                <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2" key={term}>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{term}</dt>
                    <dd className="truncate font-mono font-semibold text-foreground">{value}</dd>
                  </div>
                  <CopyButton label={copyLabel} value={value} />
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        <form className="grid gap-4 rounded-xl border border-border bg-muted/20 p-4" onSubmit={create}>
          <div className="grid gap-4 md:grid-cols-2">
            <Input
              hint={isEmailName ? `They sign in with this email. It must not have its own ${siteName} account.` : "Letters, digits, dots and dashes — or an email address."}
              label="Username or email"
              name="username"
              onChange={(event) => setLoginName(event.target.value)}
              placeholder="e.g. accountant or ram@gmail.com"
              required
              value={loginName}
            />
            <label className="grid gap-2 text-sm font-semibold text-foreground">
              <span>Password</span>
              <span className="flex h-11 items-center rounded-md border border-border bg-background focus-within:border-role-admin">
                <input
                  autoComplete="new-password"
                  className="h-full min-w-0 flex-1 bg-transparent px-3 font-mono text-sm font-normal outline-none"
                  minLength={8}
                  maxLength={72}
                  name="password"
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Type one, or generate"
                  type="text"
                  value={password}
                />
                <button
                  className="mr-1 h-9 shrink-0 rounded-md px-3 text-[12.5px] font-semibold text-primary transition hover:bg-muted"
                  onClick={() => setPassword(generatePassword())}
                  type="button"
                >
                  Generate
                </button>
              </span>
              <span className="text-[11px] font-normal text-muted-foreground">
                At least 8 characters. Leave empty and one is made for you.
              </span>
            </label>
            <Select defaultValue="24" label="Expires after" name="expiresInHours">
              {expiryOptions.map((option) => (
                <option key={option.hours} value={option.hours}>
                  {option.label}
                </option>
              ))}
            </Select>
            <Input label="Note" name="label" placeholder="Optional — who is it for?" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-[11.5px] text-muted-foreground">
              {activeCount >= limit
                ? `Limit of ${limit} active logins reached. Revoke one to add another.`
                : "It cannot change your password or manage these logins."}
            </p>
            <button
              className={cn(
                "h-10 rounded-md px-5 text-sm font-semibold text-white transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60",
                styles.button,
              )}
              disabled={busy || activeCount >= limit}
              type="submit"
            >
              {busy ? "Working…" : "Create login"}
            </button>
          </div>
        </form>

        {resource.state === "loading" ? <LoadingRows /> : null}
        {resource.state === "error" ? <EmptyState label="Logins could not be loaded." /> : null}
        {resource.state === "ready" && credentials.length === 0 ? (
          <EmptyState label={isAdmin ? "No admin logins yet." : "No temporary logins yet."} />
        ) : null}

        {resource.state === "ready" && credentials.length > 0 ? (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {credentials.map((credential) => (
              <li className="flex flex-wrap items-center gap-3 px-4 py-3" key={credential.id}>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <KeyRound aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-sm font-semibold text-foreground">{credential.username}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", STATUS_STYLES[credential.status])}>
                      {STATUS_LABELS[credential.status]}
                    </span>
                  </p>
                  <p className="mt-0.5 text-[12px] text-muted-foreground">
                    {neverExpires(credential.expiresAt) ? "Never expires" : `Expires ${formatMoment(credential.expiresAt)}`}
                    {" · "}
                    {credential.lastUsedAt
                      ? `Last used ${formatMoment(credential.lastUsedAt)} (${credential.useCount}×)`
                      : "Not used yet"}
                    {credential.label ? ` · ${credential.label}` : ""}
                  </p>
                </div>
                {credential.status === "ACTIVE" ? (
                  <button
                    className="h-8 rounded-md border border-border px-3 text-[12px] font-semibold text-foreground transition hover:border-destructive/40 hover:text-destructive disabled:opacity-60"
                    disabled={busy}
                    onClick={() => void revoke(credential)}
                    type="button"
                  >
                    Revoke
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
});
