"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { CopyButton } from "@/app/_components/payment-method-ui";
import { currency } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiRequestError, browserApi } from "@/lib/browser-api";
import { signOutRequest } from "@/lib/sign-out";
import { uploadFile } from "@/lib/uploads/uploader";
import { cn } from "@/lib/utils";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { formatHostelDate } from "@hostel/shared/calendar/bs";

type Payout = { accountName: string; accountNumber: string; bankName: string; method: "BANK" | "ESEWA" | "KHALTI" };

/** `GET /api/v1/creator` (`getCreatorDashboard`). */
export type CreatorBoard = {
  account: { email: string; image: string | null; name: string; username: string };
  code: {
    code: string;
    commissionType: "AMOUNT" | "PERCENT";
    commissionValue: number;
    discountPercent: number;
    link: string;
    offerText: string;
    status: "ACTIVE" | "INACTIVE" | "PENDING";
  } | null;
  payout: Payout | null;
  referrals: {
    boughtAt: string | null;
    commission: { amount: number; status: "EARNED" | "NONE" | "PAID" };
    hostelName: string;
    id: string;
    joinedAt: string;
    status: "LIVE" | "PENDING";
  }[];
  stats: {
    available: number;
    earned: number;
    live: number;
    paid: number;
    purchased: number;
    registered: number;
    requested: number;
  } | null;
  withdrawals: {
    amount: number;
    decidedAt: string | null;
    id: string;
    note: string;
    payout: Payout;
    requestedAt: string;
    status: "PAID" | "REJECTED" | "REQUESTED";
  }[];
};

const METHODS: { key: Payout["method"]; label: string }[] = [
  { key: "ESEWA", label: "eSewa" },
  { key: "KHALTI", label: "Khalti" },
  { key: "BANK", label: "Bank" },
];

function errorText(error: unknown) {
  if (error instanceof ApiRequestError) {
    const issues = (error.details as { issues?: { message: string }[] } | undefined)?.issues;

    return issues?.[0]?.message ?? error.message;
  }

  return error instanceof Error ? error.message : "Something went wrong.";
}

/**
 * A creator's own page at `/c/username`: their coupon to share, how many
 * hostels used it, how many bought a plan, what that earned, and the button
 * that asks for the money. Layout after the "creator overview" references;
 * colour is ours (green on white).
 */
export function CreatorDashboard({ initial }: { initial: CreatorBoard }) {
  const router = useRouter();
  const [board, setBoard] = useState(initial);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"password" | "profile" | null>(null);
  const [busy, setBusy] = useState(false);
  const { account, code, stats } = board;

  async function act(path: string, method: string, body: unknown, done: string) {
    setBusy(true);
    setNotice("");

    try {
      const next = await browserApi<CreatorBoard>(path, {
        body: body === undefined ? undefined : JSON.stringify(body),
        method,
      });

      setBoard(next);
      setNotice(done);

      return next;
    } catch (error) {
      setNotice(errorText(error));

      return null;
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    if (!board.payout) {
      setNotice("Add where to send your money first.");
      document.getElementById("payout")?.scrollIntoView({ behavior: "smooth" });

      return;
    }

    await act("/api/v1/creator/withdrawals", "POST", undefined, "Request sent. We pay it to your saved account.");
  }

  async function signOut() {
    await signOutRequest();
    router.push("/login");
    router.refresh();
  }

  const open = board.withdrawals.find((row) => row.status === "REQUESTED");

  return (
    <main className="min-h-dvh bg-background pb-16">
      <div className="relative rounded-b-[2rem] bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 pt-5 sm:px-6">
          <p className="font-heading text-base font-semibold">{PLATFORM_NAME}</p>
          <div className="flex items-center gap-1">
            <HeaderButton onClick={() => setDialog("profile")}>Edit profile</HeaderButton>
            <HeaderButton onClick={() => setDialog("password")}>Password</HeaderButton>
            <HeaderButton onClick={() => void signOut()}>Sign out</HeaderButton>
          </div>
        </div>
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-4 px-4 pb-16 pt-6 sm:px-6">
          <Avatar image={account.image} name={account.name} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-heading text-2xl font-semibold">{account.name}</h1>
            <p className="text-sm text-primary-foreground/80">@{account.username}</p>
          </div>
          {code ? <StatusPill status={code.status} /> : null}
        </div>
      </div>

      <div className="mx-auto -mt-10 max-w-5xl space-y-5 px-4 sm:px-6">
        {code ? (
          <section className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:grid-cols-[1fr_auto] sm:items-center">
            <div className="min-w-0 space-y-1">
              <p className="text-xs text-muted-foreground">Your link</p>
              <p className="truncate font-medium text-foreground">{code.link.replace(/^https?:\/\//, "")}</p>
              <p className="text-[13px] text-muted-foreground">
                {code.offerText ? `Hostels get ${code.offerText}, after the free trial.` : "Hostels get the normal free trial."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-dashed border-border px-3 py-1.5 font-mono text-sm tracking-widest text-foreground">
                {code.code}
              </span>
              <CopyButton label="Copy code" value={code.code} />
              <CopyButton label="Copy link" value={code.link} />
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground shadow-sm">
            No coupon is linked to this account yet.
          </section>
        )}

        {code?.status === "PENDING" ? (
          <Banner>We are looking at your sign-up. Your coupon works once we turn it on.</Banner>
        ) : code?.status === "INACTIVE" ? (
          <Banner>Your coupon is paused. Hostels cannot use it right now.</Banner>
        ) : null}

        {notice ? (
          <p aria-live="polite" className="rounded-xl bg-muted px-4 py-2.5 text-sm text-foreground">
            {notice}
          </p>
        ) : null}

        {stats ? (
          <>
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label="Signed up" note={`${stats.live} live`} value={String(stats.registered)} />
              <StatTile
                label="Bought a plan"
                note={stats.registered > 0 ? `${Math.round((stats.purchased / stats.registered) * 100)}% of sign-ups` : "—"}
                value={String(stats.purchased)}
              />
              <StatTile label="Earned" note={`${currency(stats.paid)} paid out`} value={currency(stats.earned)} />
              <div className="flex flex-col justify-between gap-3 rounded-2xl bg-primary p-4 text-primary-foreground">
                <div>
                  <p className="text-[13px] text-primary-foreground/80">Available</p>
                  <p className="font-heading text-2xl font-semibold">{currency(stats.available)}</p>
                  {stats.requested > 0 ? (
                    <p className="text-[12.5px] text-primary-foreground/80">{currency(stats.requested)} requested</p>
                  ) : null}
                </div>
                <Button
                  className="bg-primary-foreground text-primary hover:bg-primary-foreground/90"
                  disabled={busy || stats.available <= 0 || Boolean(open)}
                  onClick={() => void withdraw()}
                  size="sm"
                  type="button"
                >
                  {open ? "Request waiting" : "Send withdrawal request"}
                </Button>
              </div>
            </section>

            <section className="grid gap-3 md:grid-cols-2">
              <Breakdown
                parts={[
                  { label: "Bought a plan", tone: "brand", value: stats.purchased },
                  { label: "Not yet", tone: "muted", value: stats.registered - stats.purchased },
                ]}
                title="Hostels"
                total={String(stats.registered)}
              />
              <Breakdown
                parts={[
                  { label: "Paid out", tone: "brand", value: stats.paid },
                  { label: "Requested", tone: "warning", value: stats.requested },
                  { label: "Available", tone: "soft", value: stats.available },
                ]}
                format={currency}
                title="Earnings"
                total={currency(stats.earned)}
              />
            </section>

            <Section title="Hostels that used your coupon">
              {board.referrals.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No hostel has used your coupon yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {board.referrals.map((row) => (
                    <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={row.id}>
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={row.hostelName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">{row.hostelName}</p>
                          <p className="text-[12.5px] text-muted-foreground">
                            Joined {formatHostelDate(row.joinedAt)}
                            {row.boughtAt ? ` · Bought ${formatHostelDate(row.boughtAt)}` : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Chip tone={row.boughtAt ? "brand" : "muted"}>{row.boughtAt ? "Bought a plan" : "On trial"}</Chip>
                        {row.commission.status !== "NONE" ? (
                          <Chip tone={row.commission.status === "PAID" ? "brand" : "warning"}>
                            {currency(row.commission.amount)} {row.commission.status === "PAID" ? "paid" : "earned"}
                          </Chip>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <div className="grid gap-5 md:grid-cols-2">
              <PayoutForm
                busy={busy}
                onSave={(payout) => act("/api/v1/creator/payout", "PUT", payout, "Payout details saved.")}
                saved={board.payout}
              />
              <Section title="Withdrawals">
                {board.withdrawals.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">No requests yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {board.withdrawals.map((row) => (
                      <li className="flex items-center justify-between gap-3 py-3" key={row.id}>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground">{currency(row.amount)}</p>
                          <p className="truncate text-[12.5px] text-muted-foreground">
                            {formatHostelDate(row.requestedAt)} · {METHODS.find((m) => m.key === row.payout.method)?.label}{" "}
                            {row.payout.accountNumber}
                            {row.note ? ` · ${row.note}` : ""}
                          </p>
                        </div>
                        <Chip tone={row.status === "PAID" ? "brand" : row.status === "REQUESTED" ? "warning" : "muted"}>
                          {row.status === "PAID" ? "Paid" : row.status === "REQUESTED" ? "Waiting" : "Not paid"}
                        </Chip>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
          </>
        ) : null}
      </div>

      <ProfileDialog
        account={account}
        busy={busy}
        onClose={() => setDialog(null)}
        onSave={async (input) => {
          const next = await act("/api/v1/creator/profile", "PUT", input, "Profile saved.");

          if (next) {
            setDialog(null);
            // A new username is a new address.
            if (next.account.username !== account.username) {
              router.replace(`/c/${encodeURIComponent(next.account.username)}`);
            }
          }
        }}
        open={dialog === "profile"}
      />
      <PasswordDialog onClose={() => setDialog(null)} onDone={setNotice} open={dialog === "password"} />
    </main>
  );
}

function HeaderButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      className="rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-primary-foreground/90 transition hover:bg-primary-foreground/10"
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

function Avatar({ image, name, size }: { image?: string | null; name: string; size: "lg" | "sm" }) {
  const box = size === "lg" ? "size-16 text-xl" : "size-9 text-sm";

  return image ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={name} className={cn(box, "shrink-0 rounded-full object-cover ring-2 ring-primary-foreground/30")} src={image} />
  ) : (
    <span
      className={cn(
        box,
        "flex shrink-0 items-center justify-center rounded-full font-heading font-semibold",
        size === "lg" ? "bg-primary-foreground/15 text-primary-foreground" : "bg-muted text-foreground",
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function StatusPill({ status }: { status: "ACTIVE" | "INACTIVE" | "PENDING" }) {
  return (
    <span className="rounded-full bg-primary-foreground/15 px-3 py-1 text-[12.5px] font-medium">
      {status === "ACTIVE" ? "Coupon live" : status === "PENDING" ? "Under review" : "Paused"}
    </span>
  );
}

function Banner({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm text-foreground">{children}</p>;
}

function StatTile({ label, note, value }: { label: string; note: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className="font-heading text-2xl font-semibold text-foreground">{value}</p>
      <p className="text-[12.5px] text-muted-foreground">{note}</p>
    </div>
  );
}

function Section({ children, id, title }: { children: ReactNode; id?: string; title: string }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4" id={id}>
      <h2 className="mb-2 font-heading text-base font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

type Tone = "brand" | "muted" | "soft" | "warning";

const TONE_STROKE: Record<Tone, string> = {
  brand: "stroke-primary",
  muted: "stroke-muted",
  soft: "stroke-primary/40",
  warning: "stroke-warning",
};

const TONE_DOT: Record<Tone, string> = {
  brand: "bg-primary",
  muted: "bg-muted-foreground/30",
  soft: "bg-primary/40",
  warning: "bg-warning",
};

/** A ring split by share, its total in the middle, a legend beside it. */
function Breakdown({
  format = String,
  parts,
  title,
  total,
}: {
  format?: (value: number) => string;
  parts: { label: string; tone: Tone; value: number }[];
  title: string;
  total: string;
}) {
  const sum = parts.reduce((all, part) => all + Math.max(part.value, 0), 0);
  const r = 40;
  const length = 2 * Math.PI * r;
  let offset = 0;

  return (
    <section className="flex items-center gap-5 rounded-2xl border border-border bg-card p-4">
      <svg aria-hidden className="size-28 shrink-0 -rotate-90" viewBox="0 0 100 100">
        <circle className="stroke-muted" cx="50" cy="50" fill="none" r={r} strokeWidth="12" />
        {sum > 0
          ? parts.map((part) => {
              const dash = (Math.max(part.value, 0) / sum) * length;
              const circle = (
                <circle
                  className={TONE_STROKE[part.tone]}
                  cx="50"
                  cy="50"
                  fill="none"
                  key={part.label}
                  r={r}
                  strokeDasharray={`${dash} ${length - dash}`}
                  strokeDashoffset={-offset}
                  strokeWidth="12"
                />
              );

              offset += dash;

              return circle;
            })
          : null}
      </svg>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-[13px] text-muted-foreground">{title}</p>
          <p className="font-heading text-xl font-semibold text-foreground">{total}</p>
        </div>
        <ul className="space-y-1">
          {parts.map((part) => (
            <li className="flex items-center justify-between gap-2 text-[13px]" key={part.label}>
              <span className="flex items-center gap-2 text-muted-foreground">
                <span className={cn("size-2.5 rounded-full", TONE_DOT[part.tone])} />
                {part.label}
              </span>
              <span className="font-medium text-foreground">{format(part.value)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Chip({ children, tone }: { children: ReactNode; tone: Tone }) {
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-1 text-[12px] font-medium",
        tone === "brand" && "bg-primary/10 text-primary",
        tone === "warning" && "bg-warning/15 text-foreground",
        (tone === "muted" || tone === "soft") && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function PayoutForm({
  busy,
  onSave,
  saved,
}: {
  busy: boolean;
  onSave: (payout: Omit<Payout, "bankName"> & { bankName?: string }) => Promise<unknown>;
  saved: Payout | null;
}) {
  const [method, setMethod] = useState<Payout["method"]>(saved?.method ?? "ESEWA");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();

    void onSave({
      accountName: value("accountName"),
      accountNumber: value("accountNumber"),
      bankName: method === "BANK" ? value("bankName") : undefined,
      method,
    });
  }

  return (
    <Section id="payout" title="Where to send your money">
      <form className="grid gap-3" onSubmit={submit}>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="radiogroup">
          {METHODS.map((item) => (
            <button
              aria-checked={method === item.key}
              className={cn(
                "rounded-lg py-1.5 text-sm font-medium transition",
                method === item.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
              )}
              key={item.key}
              onClick={() => setMethod(item.key)}
              role="radio"
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        <Field label="Account holder's name">
          <Input defaultValue={saved?.accountName} name="accountName" required />
        </Field>
        <Field label={method === "BANK" ? "Account number" : `${method === "ESEWA" ? "eSewa" : "Khalti"} ID (phone number)`}>
          <Input defaultValue={saved?.accountNumber} inputMode={method === "BANK" ? "text" : "tel"} name="accountNumber" required />
        </Field>
        {method === "BANK" ? (
          <Field label="Bank">
            <Input defaultValue={saved?.bankName} name="bankName" required />
          </Field>
        ) : null}
        <div>
          <Button disabled={busy} type="submit">
            {saved ? "Save changes" : "Save"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function ProfileDialog({
  account,
  busy,
  onClose,
  onSave,
  open,
}: {
  account: CreatorBoard["account"];
  busy: boolean;
  onClose: () => void;
  onSave: (input: { name?: string; photoUrl?: string | null; username?: string }) => Promise<void>;
  open: boolean;
}) {
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = photo === undefined ? account.image : photo;

  async function pick(file: File | undefined) {
    if (!file) return;
    setUploading(true);

    try {
      const uploaded = await uploadFile(file, { kind: "image", label: "Profile photo", target: "public", visibility: "public" });

      if (uploaded?.url) setPhoto(uploaded.url);
    } finally {
      setUploading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const username = String(form.get("username") ?? "").trim().toLowerCase();

    void onSave({
      ...(name && name !== account.name ? { name } : {}),
      ...(username && username !== account.username ? { username } : {}),
      ...(photo !== undefined ? { photoUrl: photo } : {}),
    });
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          setPhoto(undefined);
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Hostels see your photo and name when they use your coupon.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="flex items-center gap-4">
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt={account.name} className="size-16 rounded-full object-cover" src={shown} />
            ) : (
              <span className="flex size-16 items-center justify-center rounded-full bg-muted font-heading text-xl font-semibold">
                {account.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={uploading} onClick={() => fileRef.current?.click()} size="sm" type="button" variant="outline">
                {uploading ? "Uploading…" : shown ? "Change photo" : "Add photo"}
              </Button>
              {shown ? (
                <Button onClick={() => setPhoto(null)} size="sm" type="button" variant="ghost">
                  Remove
                </Button>
              ) : null}
            </div>
            <input
              accept="image/*"
              className="hidden"
              onChange={(event) => void pick(event.target.files?.[0])}
              ref={fileRef}
              type="file"
            />
          </div>
          <Field label="Full name">
            <Input defaultValue={account.name} name="name" required />
          </Field>
          <Field hint="Your link and your login move with it." label="Username">
            <Input autoCapitalize="none" defaultValue={account.username} name="username" required />
          </Field>
          <DialogFooter>
            <Button disabled={busy || uploading} type="submit">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ onClose, onDone, open }: { onClose: () => void; onDone: (text: string) => void; open: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    setBusy(true);
    setError("");

    try {
      await browserApi("/api/v1/auth/change-password", {
        body: JSON.stringify({
          currentPassword: String(form.get("currentPassword") ?? ""),
          newPassword: String(form.get("newPassword") ?? ""),
        }),
        method: "POST",
      });
      onDone("Password changed.");
      onClose();
    } catch (submitError) {
      setError(errorText(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={(next) => (next ? null : onClose())} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>At least 8 characters.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <Field label="Current password">
            <Input autoComplete="current-password" name="currentPassword" required type="password" />
          </Field>
          <Field error={error} label="New password">
            <Input autoComplete="new-password" minLength={8} name="newPassword" required type="password" />
          </Field>
          <DialogFooter>
            <Button disabled={busy} type="submit">
              Change password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
