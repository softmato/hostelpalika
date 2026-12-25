import type { NativePart } from "@hostel/plans/native-brand";
import { NATIVE_ONCE, nativeGuide, type NativeHow, nativeStepsOf } from "@hostel/plans/native-guide";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { RowDivider } from "@/components/ui/list-row";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { toastSuccess } from "@/lib/toast";

/** What to do, in order, with what to copy and where to go. */
export function HowList({ how }: { how: NativeHow[] }) {
  return (
    <View className="gap-4">
      {how.map(({ code, link, text }, index) => (
        <View className="flex-row gap-3" key={text}>
          <Text className="w-5 font-semibold tabular-nums text-muted-foreground">{index + 1}</Text>
          <View className="flex-1 items-start gap-2">
            <Text>{text}</Text>
            {code ? (
              <Pressable
                accessibilityHint="Copies it"
                accessibilityRole="button"
                className="min-h-11 w-full justify-center rounded-lg bg-muted px-3 py-2 active:opacity-70"
                onPress={() => void Clipboard.setStringAsync(code).then(() => toastSuccess("Copied"))}
              >
                <Text className="text-sm font-medium">{code}</Text>
              </Pressable>
            ) : null}
            {link ? <Button label={link.label} onPress={() => void Linking.openURL(link.href)} size="sm" variant="outline" /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

function Entry({ how, number, onPress, open, title, when }: { how: NativeHow[]; number: number; onPress: () => void; open: boolean; title: string; when: string }) {
  const { colors } = useAppTheme();

  return (
    <View>
      {number > 1 ? <RowDivider /> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} className="min-h-12 flex-row items-center gap-3 py-3 active:opacity-70" onPress={onPress}>
        <View className={`h-7 w-7 items-center justify-center rounded-full ${open ? "bg-primary" : "bg-muted"}`}>
          <Text className={`text-xs font-semibold tabular-nums ${open ? "text-primary-foreground" : "text-foreground"}`}>{number}</Text>
        </View>
        <View className="flex-1">
          <Text className="font-medium">{title}</Text>
          <Text variant="caption">{when}</Text>
        </View>
        <Glyph color={colors.mutedForeground} name={open ? "chevron-up" : "chevron-down"} size={16} />
      </Pressable>
      {open ? (
        <View className="pb-5">
          <HowList how={how} />
        </View>
      ) : null}
    </View>
  );
}

/** How to take a client live, start to end: the same guide as superadmin on the website. */
export function NativeGuideButton({ parts, slug }: { parts?: NativePart[]; slug?: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"client" | "once">("client");
  const [at, setAt] = useState<string | null>(null);
  const rows = tab === "once" ? NATIVE_ONCE : nativeStepsOf(nativeGuide(slug), parts).map((step) => ({ ...step, when: `${step.who} · ${step.when}` }));

  return (
    <>
      <Button label="Guide" onPress={() => setOpen(true)} size="sm" variant="ghost" />
      <Sheet onClose={() => setOpen(false)} open={open} tall title="How to set up Native Branding">
        <View className="gap-3 pb-4">
          <Segmented
            onChange={setTab}
            options={[
              { label: "For each client", value: "client" },
              { label: "Once, for all", value: "once" },
            ]}
            value={tab}
          />
          <View>
            {rows.map(({ how, title, when }, index) => (
              <Entry how={how} key={title} number={index + 1} onPress={() => setAt(at === title ? null : title)} open={at === title} title={title} when={when} />
            ))}
          </View>
        </View>
      </Sheet>
    </>
  );
}
