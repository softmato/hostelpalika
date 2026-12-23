import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { readApiError } from "@/lib/api-contract";
import { signUpCreator } from "@/lib/creator-signup";
import { SITE_URL } from "@/lib/site-url";

const BLANK = { contact: "", email: "", name: "", password: "", username: "" };

/** Become a creator: an account with a coupon to share (web `/creators/join`). */
export default function JoinCreatorsScreen() {
  const [form, setForm] = useState(BLANK);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const field = (key: keyof typeof BLANK) => ({
    onChangeText: (value: string) => setForm((current) => ({ ...current, [key]: value })),
    value: form[key],
  });
  const ready =
    form.name.trim().length >= 2 && /^[A-Za-z0-9._-]{4,32}$/.test(form.username.trim()) && /\S+@\S+\.\S+/.test(form.email) && form.password.length >= 8;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const email = form.email.trim().toLowerCase();
      await signUpCreator({
        contact: form.contact.trim() || undefined,
        email,
        name: form.name.trim(),
        password: form.password,
        username: form.username.trim().toLowerCase(),
      });
      setSentTo(email);
    } catch (caught) {
      setError(readApiError(caught, "Could not sign up. Try again."));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <Screen header={<AppBar showBack title="Check your inbox" />} scroll>
        <View className="gap-5 pt-4">
          <Text>{`Open the link we sent to ${sentTo}. We turn your coupon on once we have looked at your page.`}</Text>
          <Button label="Sign in" onPress={() => router.replace("/(auth)/login")} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen
      footer={<Button disabled={!ready} label="Create account" loading={busy} onPress={() => void submit()} />}
      header={<AppBar showBack subtitle="Share your coupon. Earn when a hostel buys a plan." title="Become a creator" />}
      scroll
    >
      <View className="gap-4 pt-2">
        <Input autoCapitalize="words" autoComplete="name" label="Full name" {...field("name")} />
        <Input
          autoCapitalize="none"
          autoCorrect={false}
          hint={`4 or more letters, digits, dots or dashes. Your link: ${SITE_URL.replace(/^https?:\/\//, "")}/c/${form.username.trim().toLowerCase() || "username"}`}
          label="Username"
          {...field("username")}
        />
        <Input autoCapitalize="none" autoComplete="email" keyboardType="email-address" label="Email" {...field("email")} />
        <Input autoCapitalize="none" label="Your channel or page" maxLength={160} optional placeholder="youtube.com/@ramvlogs" {...field("contact")} />
        <Input autoCapitalize="none" autoComplete="new-password" error={error ?? undefined} hint="At least 8 characters" label="Password" secure {...field("password")} />
      </View>
    </Screen>
  );
}
