import * as Haptics from "expo-haptics";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  type AnimatedRef,
  measure,
  runOnJS,
  runOnUI,
  type SharedValue,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { Glyph } from "@/components/ui/glyph";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { keyAt, nextDigits, PIN_KEYS, PIN_LENGTH, type PinKey } from "@/lib/pin-keys";

/** A tick that lands later than this is felt as lag, so it is dropped. */
const HAPTIC_LATE_MS = 80;

const ACTIVATE = [{ name: "activate" }];

/**
 * The pad's touch. Built once per pad, so a render between two digits never
 * re-registers it; `told` is the JS side, called after the dot is already drawn.
 */
function usePadTouch(
  pad: AnimatedRef<View>,
  digits: SharedValue<string>,
  held: SharedValue<PinKey | null>,
  told: RefObject<(value: string) => void>,
) {
  return useState(() => padTouch(pad, digits, held, told))[0];
}

function padTouch(
  pad: AnimatedRef<View>,
  digits: SharedValue<string>,
  held: SharedValue<PinKey | null>,
  told: RefObject<(value: string) => void>,
) {
  const hear = (value: string, at: number) => {
    if (Date.now() - at < HAPTIC_LATE_MS) void Haptics.selectionAsync().catch(() => {});
    told.current(value);
  };

  const press = (key: PinKey | null) => {
    "worklet";
    const before = digits.get();
    const next = nextDigits(before, key);
    if (next === before) return;
    digits.set(next);
    runOnJS(hear)(next, Date.now());
  };

  const gesture = Gesture.Manual()
    .enabled(Platform.OS !== "web")
    .onTouchesDown((event) => {
      "worklet";
      const box = measure(pad);
      if (!box) return;
      event.changedTouches.forEach((finger) => {
        const key = keyAt(finger.x, finger.y, box.width, box.height);
        held.set(key);
        press(key);
      });
    })
    .onTouchesUp((event, state) => {
      "worklet";
      if (event.numberOfTouches > 0) return;
      held.set(null);
      state.fail();
    })
    .onTouchesCancelled(() => {
      "worklet";
      held.set(null);
    });

  return { gesture, type: (key: PinKey) => runOnUI(press)(key) };
}

/**
 * Four boxes and the app's own number pad — the phone keyboard never opens for
 * a PIN. The bank apps' lock, in our green. A new `error` shakes the boxes and
 * empties them for another try; so does `busy` ending. A fresh `key` empties
 * them without either.
 *
 * ## A tap never waits for JS
 *
 * On a cold open the lock sits over a portal that is still mounting, and that
 * holds the JS thread for up to a second on a budget phone. `onPressIn` and
 * `setState` both queue behind it, so the key and its dot answered a second
 * after the finger. Here the touch, the digits, the key tint and the dots all
 * live on the UI thread; JS is told afterwards (`onChange`, `onComplete`).
 *
 * One gesture covers the whole pad, not one per key: Android hands a second
 * finger's touch to every gesture already holding one, so per-key gestures
 * would type a digit twice under quick thumbs.
 *
 * The web has a single thread, so there the keys are plain `Pressable`s.
 */
export function PinPad({
  busy = false,
  error,
  onChange,
  onComplete,
  onFingerprint,
}: {
  busy?: boolean;
  error?: string | null;
  onChange?: (value: string) => void;
  onComplete: (value: string) => void;
  onFingerprint?: () => void;
}) {
  const { colors } = useAppTheme();
  const digits = useSharedValue("");
  const held = useSharedValue<PinKey | null>(null);
  const pad = useAnimatedRef<View>();
  const offset = useSharedValue(0);
  const shake = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));

  // For the screen reader only; what is drawn reads `digits`.
  const [count, setCount] = useState(0);
  const [seenError, setSeenError] = useState(error);
  if (error !== seenError) {
    setSeenError(error);
    if (error) setCount(0);
  }

  useLayoutEffect(() => {
    if (!error) return;
    digits.set("");
    offset.set(withSequence(
      withTiming(-10, { duration: 50 }),
      withTiming(10, { duration: 50 }),
      withTiming(-7, { duration: 50 }),
      withTiming(7, { duration: 50 }),
      withTiming(0, { duration: 50 }),
    ));
  }, [digits, error, offset]);

  // A full pad is shut until its verdict: no check may end and leave it full.
  useLayoutEffect(() => {
    if (!busy) return;
    return () => digits.set("");
  }, [busy, digits]);

  const latest = useRef<(value: string) => void>(() => {});
  useLayoutEffect(() => {
    latest.current = (value) => {
      setCount(value.length);
      onChange?.(value);
      if (value.length === PIN_LENGTH) onComplete(value);
    };
  });
  const touch = usePadTouch(pad, digits, held, latest);

  return (
    <View className="gap-4">
      <Animated.View
        accessibilityLabel={`${count} of ${PIN_LENGTH} digits entered`}
        className="flex-row justify-center gap-3"
        style={shake}
      >
        {[0, 1, 2, 3].map((index) => (
          <Box digits={digits} index={index} key={index} />
        ))}
      </Animated.View>

      <View className="min-h-5 items-center justify-center">
        {busy ? (
          <ActivityIndicator color={colors.brand} size="small" />
        ) : error ? (
          <Text className="text-center text-destructive" variant="caption">
            {error}
          </Text>
        ) : null}
      </View>

      <GestureDetector gesture={touch.gesture}>
        <View className="flex-row flex-wrap" collapsable={false} ref={pad}>
          {PIN_KEYS.map((key) => (
            <View className="w-1/3 p-1" key={key}>
              {key === "finger" && !onFingerprint ? null : (
                <Key
                  disabled={busy}
                  held={held}
                  name={key}
                  // The biometric sheet opens on release, so a brushed key cannot pop it.
                  onPress={key === "finger" ? onFingerprint : undefined}
                  onType={key === "finger" ? undefined : () => touch.type(key)}
                >
                  {key === "back" ? (
                    <Glyph name="backspace" color={colors.mutedForeground} size={26} strokeWidth={1.8} />
                  ) : key === "finger" ? (
                    <Glyph name="finger-print" color={colors.brand} size={30} strokeWidth={1.6} />
                  ) : (
                    <Text className="text-2xl font-semibold text-foreground" variant={null}>
                      {key}
                    </Text>
                  )}
                </Key>
              )}
            </View>
          ))}
        </View>
      </GestureDetector>
    </View>
  );
}

/** Both layers stay mounted and only their opacity moves, which needs no React render. */
function Box({ digits, index }: { digits: SharedValue<string>; index: number }) {
  const next = useAnimatedStyle(() => ({ opacity: digits.get().length === index ? 1 : 0 }));
  const dot = useAnimatedStyle(() => ({ opacity: digits.get().length > index ? 1 : 0 }));

  return (
    <View className="h-14 w-14 items-center justify-center rounded-2xl bg-muted">
      <Animated.View
        className="absolute inset-0 rounded-2xl border-2 border-brand bg-card"
        style={next}
      />
      <Animated.View className="h-3.5 w-3.5 rounded-full bg-foreground" style={dot} />
    </View>
  );
}

function Key({
  children,
  disabled,
  held,
  name,
  onPress,
  onType,
}: {
  children: ReactNode;
  disabled: boolean;
  held: SharedValue<PinKey | null>;
  name: PinKey;
  onPress?: () => void;
  /** Web touches and screen readers; a finger on the phone goes through the pad's gesture. */
  onType?: () => void;
}) {
  const tint = useAnimatedStyle(() => ({ opacity: held.get() === name ? 1 : 0 }));

  return (
    <Pressable
      accessibilityActions={onType ? ACTIVATE : undefined}
      accessibilityLabel={name === "back" ? "Delete" : name === "finger" ? "Use biometric" : name}
      accessibilityRole="button"
      className={`h-16 items-center justify-center overflow-hidden rounded-2xl ${
        Platform.OS === "web" ? "active:bg-brand-soft" : ""
      }`}
      disabled={disabled}
      onAccessibilityAction={onType}
      onPress={onPress}
      onPressIn={Platform.OS === "web" ? onType : undefined}
    >
      <Animated.View className="absolute inset-0 bg-brand-soft" style={tint} />
      {children}
    </Pressable>
  );
}
