import { NATIVE_WORK_NAMES, type NativeDue, type NativeProgressStep, type NativeSaid, type NativeWork } from "@hostel/plans/native-brand";
import type { ReactNode } from "react";
import { View } from "react-native";

import { Badge } from "@/components/ui/badge";
import { Glyph } from "@/components/ui/glyph";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";

/** The way to live, with what to do on the step that is now. The website's `ProgressList`. */
export function NativeProgress({ action, steps }: { action?: ReactNode; steps: NativeProgressStep[] }) {
  const { colors } = useAppTheme();

  return (
    <View>
      {steps.map((step, at) => (
        <View className="flex-row gap-3" key={step.key}>
          <View className="items-center">
            {step.state === "done" ? (
              <Glyph color={colors.primary} name="checkmark-circle" size={26} />
            ) : (
              <View className={`h-[26px] w-[26px] items-center justify-center rounded-full ${step.state === "now" ? "bg-primary" : "border border-border"}`}>
                <Text className={`text-[12px] font-semibold ${step.state === "now" ? "text-primary-foreground" : "text-muted-foreground"}`}>{at + 1}</Text>
              </View>
            )}
            {at < steps.length - 1 ? <View className={`my-1 w-px flex-1 ${step.state === "done" ? "bg-primary/50" : "bg-border"}`} /> : null}
          </View>
          <View className={`min-w-0 flex-1 pt-0.5 ${at < steps.length - 1 ? "pb-4" : ""}`}>
            <Text accessibilityLabel={step.state === "done" ? `${step.title}, done` : step.title} className={`text-[14.5px] ${step.state === "now" ? "font-semibold text-foreground" : step.state === "done" ? "text-muted-foreground" : "font-medium text-foreground"}`}>
              {step.title}
            </Text>
            {step.state === "done" ? null : <Text variant="caption">{step.text}</Text>}
            {step.state === "now" && action ? <View className="gap-2 pt-3">{action}</View> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Our work, and what of it is ready. The website's `WorkList`. */
export function NativeWorkList({ work }: { work: NativeWork[] }) {
  const { colors } = useAppTheme();

  return (
    <View className="gap-2">
      {work.map(({ done, key }) => (
        <View accessible className="flex-row items-center gap-2" key={key}>
          {done ? <Glyph color={colors.primary} name="checkmark-circle" size={18} /> : <View className="h-[18px] w-[18px] rounded-full border border-border" />}
          <Text className={done ? "text-muted-foreground" : "font-medium text-foreground"}>{NATIVE_WORK_NAMES[key] ?? key}</Text>
          {done ? <Text variant="caption">Ready</Text> : null}
        </View>
      ))}
    </View>
  );
}

const DUE = { later: { label: "Later", tone: "neutral" }, now: { label: "Due now", tone: "warning" }, paid: { label: "Paid", tone: "success" } } as const;

/** What a client pays, and when. For platform staff only: Google Play wants no prices with an owner. The website's `DuesList`. */
export function NativeDuesList({ dues }: { dues: NativeDue[] }) {
  const begun = dues.some(({ state }) => state !== "later");

  return (
    <View className="gap-4">
      {dues.map((due) => (
        <View className="flex-row items-start gap-3" key={due.key}>
          <View className="flex-1 gap-0.5">
            <Text className="font-medium text-foreground">{due.title}</Text>
            <Text variant="caption">{due.when}</Text>
          </View>
          <View className="items-end gap-1">
            <Text className="font-semibold text-foreground">{`NPR ${due.amount.toLocaleString("en-IN")}`}</Text>
            {begun ? <Badge {...DUE[due.state]} /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/** What we wrote about the work, newest first. */
export function NativeNews({ news }: { news: NativeSaid[] }) {
  const dates = useDates();

  return (
    <View className="gap-3">
      {news.slice(0, 5).map((one) => (
        <View className="gap-0.5" key={one.at}>
          <Text>{one.text}</Text>
          <Text variant="caption">{dates.date(one.at)}</Text>
        </View>
      ))}
    </View>
  );
}
