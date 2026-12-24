import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Image, View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { api } from "@/lib/api";
import { type ApiEnvelope, readApiError, unwrap } from "@/lib/api-contract";
import { toastError, toastSuccess } from "@/lib/toast";
import { backlinkBadgeHtml } from "@hostel/brand/backlink-badge";
import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/brand/brand";

type Status = "NOT_FOUND" | "SELF_REPORTED" | "UNREACHABLE" | "VERIFIED";
type Backlink = { backlink: { checkedAt: string | null; status: Status | null; url: string }; notLive: string | null; pageUrl: string };

const STATUS: Record<Status, { done: boolean; text: string }> = {
  NOT_FOUND: { done: false, text: `Page opened, but no link to ${PLATFORM_NAME} yet.` },
  SELF_REPORTED: { done: true, text: "Saved. Social pages can't be checked, so we take your word." },
  UNREACHABLE: { done: false, text: "We couldn't open that page." },
  VERIFIED: { done: true, text: "Link found." },
};

const getBacklink = async () => unwrap(await api.get<ApiEnvelope<Backlink>>("/hostel-admin/backlink"));
const saveBacklink = async (url: string) => unwrap(await api.put<ApiEnvelope<Backlink>>("/hostel-admin/backlink", { url }));

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-1">
      <Text variant="caption">{label}</Text>
      <View className="flex-row items-center gap-2 rounded-xl border border-border bg-muted/40 py-1 pl-3 pr-1">
        <Text className="flex-1 text-[13px]" numberOfLines={1}>
          {value}
        </Text>
        <Button
          label="Copy"
          icon="copy"
          onPress={async () => {
            await Clipboard.setStringAsync(value);
            toastSuccess("Copied");
          }}
          size="sm"
          variant="ghost"
        />
      </View>
    </View>
  );
}

/** What the pasted badge looks like on their site (light). The web portal renders the HTML itself. */
function BadgePreview() {
  return (
    <View className="items-center rounded-xl border border-border bg-muted/40 py-5">
      <View className="flex-row items-center gap-2.5 rounded-xl border border-[#dfe5e1] bg-white py-2 pl-3 pr-4">
        <Image source={{ uri: `${PLATFORM_SITE_URL}/brand/hostelpalika-mark.png` }} style={{ height: 28, width: 44 }} />
        <View>
          <Text className="text-[11px] text-[#5f6b64]">Find us on</Text>
          <Text className="text-[16px] font-bold text-[#111]">{PLATFORM_NAME}</Text>
        </View>
      </View>
    </View>
  );
}

/** Your page → your HostelPalika page → Google: why the link helps, drawn rather than told. */
function Diagram({ pageUrl }: { pageUrl: string }) {
  const { colors } = useAppTheme();
  const arrow = <Glyph color={colors.primary} name="arrow-forward" size={18} />;
  const node = "flex-1 items-center gap-1.5 rounded-2xl border border-border bg-card px-2 py-3";

  return (
    <View accessibilityLabel={`A link from your own site to your ${PLATFORM_NAME} page helps both show higher on Google.`} className="flex-row items-center gap-1.5">
      <View className={node}>
        <Glyph color={colors.foreground} name="globe" size={22} />
        <Text className="text-center text-[11.5px] font-semibold">Your site or Facebook</Text>
      </View>
      {arrow}
      <View className={`${node} border-primary/40 bg-primary/5`}>
        <Glyph color={colors.primary} name="link" size={22} />
        <Text className="text-center text-[11.5px] font-semibold" numberOfLines={2}>
          {pageUrl.replace(/^https?:\/\//, "")}
        </Text>
      </View>
      {arrow}
      <View className={node}>
        <Glyph color={colors.foreground} name="trending-up" size={22} />
        <Text className="text-center text-[11.5px] font-semibold">Higher on Google</Text>
      </View>
    </View>
  );
}

/** Settings → Link to us: the page to link to, ready to paste, and a check that the link is there. Optional. */
export default function BacklinkScreen() {
  const dates = useDates();
  const { colors } = useAppTheme();
  const resource = useResource<Backlink>(getBacklink, { cacheKey: "admin-backlink" });
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const header = <AppBar accent centerTitle showBack title="Link to Us" />;

  if (resource.loading) {
    return (
      <Screen header={header}>
        <SkeletonCard rows={4} />
      </Screen>
    );
  }
  const data = resource.data;
  if (resource.error || !data) {
    return (
      <Screen header={header}>
        <ErrorState message={resource.error ?? "Could not load."} onRetry={resource.refresh} />
      </Screen>
    );
  }

  const value = url ?? data.backlink.url;
  const status = data.backlink.status ? STATUS[data.backlink.status] : null;

  async function save(next: string) {
    setBusy(true);
    try {
      const saved = await saveBacklink(next);
      resource.setData(() => saved);
      setUrl(null);
    } catch (error) {
      toastError("Could not check the link", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen header={header} scroll>
      <View className="gap-5 pt-1">
        {data.notLive ? (
          <Card className="flex-row items-start gap-2 border-warning/40 bg-warning/10">
            <Glyph color={colors.warning} name="alert-circle" size={18} />
            <View className="flex-1">
              <Text className="font-semibold">Your hostel is not published yet</Text>
              <Text variant="caption">{data.notLive} Until it is, this link opens a &ldquo;not found&rdquo; page.</Text>
            </View>
          </Card>
        ) : null}
        <Diagram pageUrl={data.pageUrl} />

        <View>
          <SectionHeader title="Copy" />
          <Card className="gap-3">
            <CopyRow label="Your page" value={data.pageUrl} />
            <View className="gap-1">
              <Text variant="caption">Badge for your website footer</Text>
              <BadgePreview />
            </View>
            <CopyRow label="Badge code (HTML)" value={backlinkBadgeHtml(data.pageUrl)} />
          </Card>
        </View>

        <View>
          <SectionHeader title="Check" />
          <Card className="gap-3">
            <Input
              autoCapitalize="none"
              keyboardType="url"
              label="Where did you add it?"
              onChangeText={setUrl}
              placeholder="https://yourhostel.com"
              value={value}
            />
            {status ? (
              <View className="flex-row items-center gap-2">
                <Glyph color={status.done ? colors.success : colors.warning} name={status.done ? "checkmark-circle" : "alert-circle"} size={18} />
                <Text className="flex-1" variant="caption">
                  {status.text}
                  {data.backlink.checkedAt ? ` · ${dates.date(data.backlink.checkedAt)}` : ""}
                </Text>
              </View>
            ) : null}
            <View className="flex-row gap-2">
              {data.backlink.url ? (
                <Button className="flex-1" disabled={busy} label="Remove" onPress={() => void save("")} variant="outline" />
              ) : null}
              <Button className="flex-[2]" disabled={!value.trim()} label="Check" loading={busy} onPress={() => void save(value.trim())} />
            </View>
          </Card>
        </View>
      </View>
    </Screen>
  );
}
