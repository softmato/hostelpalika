"use client";

import { EMAIL_TOPICS, type EmailAudience, MUTABLE_CATEGORIES } from "@hostel/shared/constants/notification-topics";
import { useEffect, useState } from "react";

import { EmptyInline } from "@/app/_components/portal-dashboard-ui";
import { LoadingRows } from "@/app/_components/shared-ui";
import { SettingRow } from "@/components/section-panes";
import { Switch } from "@/components/ui/switch";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";
import { disableBrowserPush, enableBrowserPush, readPushStatus, readPushSupport } from "@/lib/web-push-client";
import { toast } from "@/stores/toast-store";

const PREFERENCES = "/api/v1/account/notification-preferences";
const EMAILS = "/api/v1/account/email-preferences";

type Preference = {
  mutedCategories: string[];
  pushEnabled: boolean;
  quietHoursEnabled: boolean;
  quietHoursEnd: number;
  quietHoursStart: number;
};

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const PUSH_PROBLEM = {
  denied: "This browser blocks notifications. Allow them for this site first.",
  failed: "This browser could not be set up. Try again.",
  unconfigured: "Browser notifications are not available right now.",
  unsupported: "This browser cannot show notifications.",
} as const;

/** The app's Settings › Notifications, on the web: this browser, quiet hours, what to mute, which emails. */
export function NotificationSettings({ emails }: { emails: EmailAudience | null }) {
  return (
    <div>
      <ThisBrowser />
      <Preferences />
      {emails ? <Emails audience={emails} /> : null}
    </div>
  );
}

function ThisBrowser() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;

    void readPushStatus().then((status) => {
      const support = readPushSupport();

      if (live) setOn(Boolean(status?.enabled) && support.supported && support.permission === "granted");
    });

    return () => {
      live = false;
    };
  }, []);

  async function change(next: boolean) {
    setBusy(true);
    if (next) {
      const result = await enableBrowserPush();

      setOn(result.ok);
      if (!result.ok) toast.error({ description: PUSH_PROBLEM[result.reason], title: "Not turned on" });
    } else {
      setOn(!(await disableBrowserPush()));
    }
    setBusy(false);
  }

  return (
    <SettingRow note="Alerts from this browser, even when the page is closed." title="Notify me here">
      <Switch checked={on === true} disabled={busy || on === null} label="Notify me in this browser" onChange={(next) => void change(next)} />
    </SettingRow>
  );
}

function Preferences() {
  const resource = usePortalResource<{ preference: Preference }>(PREFERENCES, { errorMessage: "Your settings could not be loaded." });
  // What was just chosen shows at once; the server's answer replaces it.
  const [draft, setDraft] = useState<Preference | null>(null);
  const preference = draft ?? resource.data?.preference ?? null;

  if (!preference) {
    return resource.state === "error" ? <EmptyInline label={resource.message || "Your settings could not be loaded."} /> : <LoadingRows />;
  }

  async function patch(change: Partial<Preference>) {
    setDraft({ ...preference!, ...change });
    try {
      const saved = await browserApi<{ preference: Preference }>(PREFERENCES, { body: JSON.stringify(change), method: "PATCH" });

      setDraft(saved.preference);
    } catch (error) {
      setDraft(null);
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not saved" });
    }
  }

  const time = (key: "quietHoursEnd" | "quietHoursStart", label: string) => (
    <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
      {label}
      <input
        className="h-9 rounded-md border border-border bg-background px-2 text-[13.5px] text-foreground tabular-nums"
        onChange={(event) => {
          const [hour, minute] = event.target.value.split(":").map(Number);

          if (Number.isInteger(hour) && Number.isInteger(minute)) void patch({ [key]: hour! * 60 + minute! });
        }}
        type="time"
        value={clock(preference[key])}
      />
    </label>
  );

  return (
    <>
      <SettingRow note="On your phone and in browsers. An SOS always comes through." title="Push notifications">
        <Switch checked={preference.pushEnabled} label="Push notifications" onChange={(pushEnabled) => void patch({ pushEnabled })} />
      </SettingRow>
      <SettingRow note="Nothing makes a sound between these times." title="Quiet hours">
        {preference.quietHoursEnabled && preference.pushEnabled ? (
          <>
            {time("quietHoursStart", "From")}
            {time("quietHoursEnd", "To")}
          </>
        ) : null}
        <Switch
          checked={preference.quietHoursEnabled}
          disabled={!preference.pushEnabled}
          label="Quiet hours"
          onChange={(quietHoursEnabled) => void patch({ quietHoursEnabled })}
        />
      </SettingRow>
      {MUTABLE_CATEGORIES.map((category) => {
        const muted = preference.mutedCategories.includes(category.value);

        return (
          <SettingRow key={category.value} note={category.description} title={category.label}>
            <Switch
              checked={!muted}
              disabled={!preference.pushEnabled}
              label={`${category.label} notifications`}
              onChange={(receive) =>
                void patch({
                  mutedCategories: receive
                    ? preference.mutedCategories.filter((value) => value !== category.value)
                    : [...preference.mutedCategories, category.value],
                })
              }
            />
          </SettingRow>
        );
      })}
    </>
  );
}

function Emails({ audience }: { audience: EmailAudience }) {
  const resource = usePortalResource<{ preference: { hasEmail: boolean; mutedTopics: string[] } }>(EMAILS, {
    errorMessage: "Your email settings could not be loaded.",
  });
  const [draft, setDraft] = useState<string[] | null>(null);
  const preference = resource.data?.preference;

  if (!preference?.hasEmail) return null;

  const muted = draft ?? preference.mutedTopics;

  async function change(topic: string, receive: boolean) {
    const next = receive ? muted.filter((value) => value !== topic) : [...muted, topic];

    setDraft(next);
    try {
      await browserApi(EMAILS, { body: JSON.stringify({ mutedTopics: next }), method: "PATCH" });
    } catch (error) {
      setDraft(null);
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not saved" });
    }
  }

  return (
    <section className="mt-6">
      <h3 className="font-heading text-[15px] font-semibold">Emails</h3>
      <p className="mb-4 text-[12.5px] text-muted-foreground">Receipts, codes, billing and safety emails always send.</p>
      {EMAIL_TOPICS.filter((topic) => topic.audience === audience).map((topic) => (
        <SettingRow key={topic.value} note={topic.description} title={topic.label}>
          <Switch
            checked={!muted.includes(topic.value)}
            label={`${topic.label} emails`}
            onChange={(receive) => void change(topic.value, receive)}
          />
        </SettingRow>
      ))}
    </section>
  );
}
