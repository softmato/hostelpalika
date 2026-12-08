import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { ListRow } from "@/components/ui/list-row";
import { Money } from "@/components/ui/money";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useAppTheme } from "@/hooks/use-app-theme";
import { type AdminSubscription, hasClaimInReview } from "@/lib/admin-api";
import { rechargedTo } from "@/lib/admin-home";

/**
 * "Pay this much, by this date" — the plan shortfall a team registration leaves.
 *
 * ## Why this card exists at all
 *
 * A hostel our field team registered goes live the moment the agent submits it,
 * whether or not the owner paid the whole plan price that day. Anything short
 * becomes a due, and the owner is then running a published listing while owing
 * money — so the reminder has to reach them where they actually work, which for
 * most hostel owners is the phone rather than the portal.
 *
 * ## Why it is a card and not a strip
 *
 * `NOTES.md` §11: two registers of information in one card, separated by a rule
 * — the claim on top, the position below it. That is exactly the shape of this
 * message. The amount and what it is for lead; the deadline and the action sit
 * under a hairline. A one-line coloured strip could carry the number but not the
 * date, and the date is the half that makes it actionable.
 *
 * The tone is `warning`, not `destructive`. Nothing has gone wrong — an agreement
 * is being honoured on a schedule — and painting it red would make an ordinary
 * instalment look like a suspension notice.
 *
 * ## It renders nothing far more often than it renders
 *
 * Every hostel that registered itself paid before it was published, so it never
 * owes anything and never sees this. `PAST_DUE` with money actually outstanding
 * is the only state that produces a card; everything else returns `null` rather
 * than an empty state, because there is no news to give.
 *
 * ## Two states, and the second one exists to stop a hostel paying twice
 *
 * A balance stays outstanding while a manual payment claim is being reviewed —
 * only settled money moves it — so an owner who paid an hour ago and sent us
 * the screenshot on the website would otherwise be looking at exactly the card
 * they were looking at before. The natural reading of that is that the first
 * attempt did not take. So while a claim is in review the card says so; the
 * amount stays, because it is still owed and the card would be lying by
 * omission without it.
 *
 * ## It states the balance and never takes the payment
 *
 * No *Pay now*, no link to the website, no QR — and that is the store's rule,
 * not a gap. A plan is business software, and Google Play's Payments policy
 * requires Play Billing for that when it is bought in the app, and bans in-app
 * buttons, links, webviews and messaging that lead to any other way of paying.
 * The owner pays on the website's billing page. This card gives them the amount,
 * the deadline and the invoice, which is everything a payment made elsewhere
 * needs.
 *
 * `manage/pay-plan` (our QR plus a proof upload) was removed on 2026-09-15 for
 * exactly this reason. Do not add a pay or "open the website" button back: it is
 * the pattern the policy names.
 */
export function SubscriptionDueCard({
  state,
}: {
  state: AdminSubscription | null;
}) {
  const dates = useDates();

  if (
    !state ||
    state.subscription.status !== "PAST_DUE" ||
    state.outstanding <= 0
  ) {
    return null;
  }

  const reviewing = hasClaimInReview(state);

  /*
   * The date, in the reader's own calendar — not "in 12 days".
   *
   * A countdown has to read the clock during render, which is impure and gives
   * a number that silently goes stale on a screen somebody leaves open. The date
   * is also the more useful half: an owner arranging a payment needs the day
   * they have to hit, and `useDates` gives it to them in Bikram Sambat if that
   * is what they read the rest of the app in.
   */

  return (
    <Card className="gap-3 border-warning/40 bg-warning/5">
      <ListRow
        icon={reviewing ? "time" : "alert-circle"}
        right={<Money owed size="large" value={state.outstanding} />}
        subtitle={
          reviewing
            ? "We are checking the proof you sent"
            : state.subscription.planName
              ? `Balance on your ${state.subscription.planName}`
              : "Balance on your plan"
        }
        title={reviewing ? "Payment in review" : "Payment due"}
      />

      {/*
        Date on its own line, the action on the next: the long form of a BS date
        ("Aswin 8, 2083 BS · Thursday") beside a button is wider than a 360dp
        card.
      */}
      <View className="gap-3 border-t border-border pt-3">
        <Text variant="caption">
          {reviewing
            ? "We will email you within 1–2 working days. Your plan keeps working until then."
            : state.subscription.dueBy
              ? `Due by ${dates.dateLong(state.subscription.dueBy)}`
              : "Your listing stays live in the meantime."}
        </Text>

        <View className="flex-row items-center justify-end">
          {/*
            The card's one action is the invoice. The owner may want to check
            what the balance is actually for, forward it to whoever holds the
            money, or see what was already collected in the field. Sending them
            to hunt for it under More is how a due card becomes something people
            dismiss rather than act on.
          */}
          <Button
            label="View billing"
            onPress={() => router.push("/manage/billing")}
            size="sm"
            variant="outline"
          />
        </View>
      </View>
    </Card>
  );
}

/**
 * The home welcome is shown once per subscription on this device. Billing
 * displays the same card throughout the free period.
 */
export function FreeMonthCard({
  placement = "home",
  state,
}: {
  placement?: "billing" | "home";
  state: AdminSubscription | null;
}) {
  const dates = useDates();
  const { colors, isDark } = useAppTheme();
  const reducedMotion = useReducedMotion();
  const [glow] = useState(() => new Animated.Value(0));
  const [shownKey, setShownKey] = useState<string | null>(null);
  const now = state?.subscription.freeMonthNow;
  const key = state?.subscription.id
    ? `hostel-free-welcome:${state.subscription.id}`
    : null;
  const isWelcome = placement === "home" && shownKey === key;

  useEffect(() => {
    if (placement !== "home" || !now || !key) return;
    let active = true;
    AsyncStorage.getItem(key)
      .then((seen) => {
        if (active && seen !== "seen") setShownKey(key);
      })
      .catch(() => {
        if (active) setShownKey(key);
      });
    return () => {
      active = false;
    };
  }, [key, now, placement]);

  useEffect(() => {
    if (!isWelcome || !key) return;
    void AsyncStorage.setItem(key, "seen").catch(() => undefined);
    if (reducedMotion) return;
    const animation = Animated.sequence([
      Animated.timing(glow, {
        duration: 500,
        toValue: 0.7,
        useNativeDriver: true,
      }),
      Animated.timing(glow, {
        duration: 850,
        toValue: 0,
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [glow, isWelcome, key, reducedMotion]);

  if (!state || !now || (placement === "home" && !isWelcome)) {
    return null;
  }

  return (
    <Card className="overflow-hidden border-warning/30" padding="p-0">
      <LinearGradient
        colors={
          isDark
            ? ["#352816", "#29291f", "#19332c"]
            : ["#fff8e7", "#fffdf6", "#edf9f2"]
        }
        end={{ x: 1, y: 0.5 }}
        start={{ x: 0, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
      {isWelcome && !reducedMotion ? (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: glow }]}
        >
          <LinearGradient
            colors={["transparent", "#fff5c4", "transparent"]}
            end={{ x: 1, y: 1 }}
            start={{ x: 0, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
      <View className="gap-3 p-4">
        <View className="flex-row items-start gap-3">
          <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-warning/20 bg-card/70">
            <Glyph color={colors.warning} name="gift" size={21} />
          </View>
          <View className="flex-1 gap-1">
            <View className="flex-row items-start gap-1.5">
              <Glyph
                color={colors.warning}
                name="sparkles"
                size={16}
                style={{ marginTop: 1 }}
              />
              <Text
                className="flex-1 text-sm font-semibold text-foreground"
                variant={null}
              >
                Enjoy the free{" "}
                {state.subscription.planName
                  ? `${state.subscription.planName} plan`
                  : "plan"}{" "}
                this month
              </Text>
            </View>
            <Text variant="caption">
              {now.left > 0
                ? `${now.left} more free ${now.left === 1 ? "month" : "months"} after this one`
                : "Your last free month"}
            </Text>
          </View>
        </View>
        <View className="border-t border-warning/20 pt-3">
          <Text variant="caption">
            Free month {now.month} of {now.of} · free until{" "}
            {dates.dateLong(state.subscription.freeUntil ?? now.endsAt)}
          </Text>
        </View>
      </View>
    </Card>
  );
}

/** Seconds "I got it" stays locked, so a stray tap cannot dismiss the sheet unread. */
const RECHARGED_LOCK_SECONDS = 3;

/**
 * "Plan recharged" — once per extension of the plan, on this phone.
 *
 * The phone keeps the last `currentPeriodEnd` it saw; when the live one is
 * later the plan was recharged (superadmin Recharge, an online payment, a
 * confirmed claim) and this sheet says so. The first sight is only remembered,
 * and a free month is FreeMonthCard's news, not this one. For its first
 * 3 seconds nothing closes it: no backdrop, drag, back or button.
 */
export function PlanRechargedSheet({ state }: { state: AdminSubscription | null }) {
  const dates = useDates();
  const { colors } = useAppTheme();
  const subscription = state?.subscription;
  const end = subscription?.currentPeriodEnd ?? null;
  const key = subscription?.id ? `plan-recharged:${subscription.id}` : null;
  const showable = subscription?.status === "ACTIVE" && !subscription.freeMonthNow;
  const [shown, setShown] = useState<string | null>(null);
  const [left, setLeft] = useState(RECHARGED_LOCK_SECONDS);

  useEffect(() => {
    if (!key || !end) return;
    let active = true;
    AsyncStorage.getItem(key)
      .then((seen) => {
        if (!active) return;
        const to = rechargedTo(seen, end, showable);
        if (!to) {
          if (seen !== end) void AsyncStorage.setItem(key, end);
          return;
        }
        setLeft(RECHARGED_LOCK_SECONDS);
        setShown(to);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [end, key, showable]);

  useEffect(() => {
    if (!shown || left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left, shown]);

  const locked = left > 0;

  function close() {
    if (locked || !shown || !key) return;
    void AsyncStorage.setItem(key, shown).catch(() => undefined);
    setShown(null);
  }

  return (
    <Sheet fitContent locked={locked} onClose={close} open={shown !== null}>
      <View className="items-center gap-3 pb-2 pt-4">
        <View className="h-28 w-28 items-center justify-center rounded-full bg-brand-soft">
          <Glyph color={colors.brand} name="gift" size={52} strokeWidth={2.2} />
        </View>
        <View className="flex-row items-center gap-1.5">
          <Glyph color={colors.brand} name="sparkles" size={18} />
          <Text className="text-center" variant="title">
            Plan recharged
          </Text>
        </View>
        <Text className="text-center" variant="muted">
          Your {subscription?.planName ? `${subscription.planName} plan` : "plan"} is recharged
          {subscription?.lifetimeSince ? " for life" : shown ? ` · runs until ${dates.dateLong(shown)}` : ""}. Enjoy!
        </Text>
      </View>
      <View className="pt-4">
        <Button
          disabled={locked}
          label={locked ? `I got it (${left})` : "I got it"}
          onPress={close}
        />
      </View>
    </Sheet>
  );
}
