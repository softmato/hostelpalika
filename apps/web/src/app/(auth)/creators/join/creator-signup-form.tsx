"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { apiFetch } from "@/lib/api-url";

import { AuthError, AuthField, AuthHeading, PasswordInput, authInputClass, authPrimaryButtonClass } from "../../auth-fields";
import { AuthShell } from "../../auth-shell";

/**
 * Creator sign-up (`POST /api/v1/public/creators`). The account waits on its
 * email link like any sign-up; the coupon waits on a superadmin, who sets the
 * offer and the commission and turns it on.
 */
export function CreatorSignupForm() {
  const [form, setForm] = useState({ contact: "", email: "", name: "", password: "", username: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);

    try {
      const response = await apiFetch("/api/v1/public/creators", {
        body: JSON.stringify({
          contact: form.contact.trim() || undefined,
          email: form.email.trim().toLowerCase(),
          name: form.name.trim(),
          password: form.password,
          username: form.username.trim().toLowerCase(),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        data?: { email: string };
        details?: { issues?: { message: string }[] };
        message?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.details?.issues?.[0]?.message ?? payload?.message ?? "Could not sign up. Try again.");
      }

      setSentTo(payload?.data?.email ?? form.email);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not sign up. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const footer = (
    <>
      Already a creator?{" "}
      <Link className="font-semibold text-[#0A8A4B] hover:underline" href="/login">
        Log in
      </Link>
    </>
  );

  if (sentTo) {
    return (
      <AuthShell footer={footer} mode="signup">
        <AuthHeading
          subtitle={`Open the link we sent to ${sentTo}. We turn your coupon on once we have looked at your page.`}
          title="Check your inbox"
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell footer={footer} mode="signup">
      <div className="flex flex-col gap-7">
        <AuthHeading subtitle="Share your coupon. Earn when a hostel buys a plan." title="Become a creator" />
        <AuthError message={error} />
        <form className="flex flex-col gap-5" onSubmit={submit}>
          <AuthField htmlFor="creator-name" label="Full name">
            <input
              autoComplete="name"
              className={authInputClass}
              id="creator-name"
              onChange={(event) => set("name")(event.target.value)}
              required
              value={form.name}
            />
          </AuthField>
          <AuthField hint="Your link becomes hostelpalika.com/c/username." htmlFor="creator-username" label="Username">
            <input
              autoCapitalize="none"
              autoComplete="username"
              className={authInputClass}
              id="creator-username"
              onChange={(event) => set("username")(event.target.value)}
              pattern="[A-Za-z0-9._\-]{4,32}"
              placeholder="ram.vlogs"
              required
              value={form.username}
            />
          </AuthField>
          <AuthField htmlFor="creator-email" label="Email">
            <input
              autoComplete="email"
              className={authInputClass}
              id="creator-email"
              onChange={(event) => set("email")(event.target.value)}
              required
              type="email"
              value={form.email}
            />
          </AuthField>
          <AuthField htmlFor="creator-contact" label="Your channel or page">
            <input
              className={authInputClass}
              id="creator-contact"
              maxLength={160}
              onChange={(event) => set("contact")(event.target.value)}
              placeholder="youtube.com/@ramvlogs"
              value={form.contact}
            />
          </AuthField>
          <AuthField htmlFor="creator-password" label="Password">
            <PasswordInput
              autoComplete="new-password"
              id="creator-password"
              minLength={8}
              onChange={set("password")}
              placeholder="At least 8 characters"
              value={form.password}
            />
          </AuthField>
          <button className={authPrimaryButtonClass} disabled={busy} type="submit">
            {busy ? "Creating…" : "Create account"}
          </button>
        </form>
      </div>
    </AuthShell>
  );
}
