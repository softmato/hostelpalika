"use client";

import { useCallback, useEffect } from "react";

import { Delete } from "@/components/icons";

/**
 * Four boxes and an on-screen number pad — no text field, so a phone never
 * opens its own keyboard over it. A desktop keyboard still types into it.
 */
export function PinBoxes({
  disabled,
  label,
  onChange,
  onComplete,
  shake,
  value,
}: {
  disabled?: boolean;
  label: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  shake?: boolean;
  value: string;
}) {
  const press = useCallback(
    (key: string) => {
      if (disabled) return;
      if (key === "back") {
        onChange(value.slice(0, -1));
        return;
      }
      if (value.length >= 4) return;
      const next = value + key;
      onChange(next);
      if (next.length === 4) onComplete?.(next);
    },
    [disabled, onChange, onComplete, value],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === "Backspace") press("back");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press]);

  return (
    <div className="space-y-6">
      <div
        aria-label={`${label}: ${value.length} of 4 digits`}
        className={`flex justify-center gap-3 ${shake ? "animate-[pin-shake_0.35s]" : ""}`}
        role="status"
      >
        {[0, 1, 2, 3].map((index) => {
          const filled = index < value.length;
          const active = index === Math.min(value.length, 3) && !disabled;
          return (
            <span
              className={`flex size-14 items-center justify-center rounded-2xl border-2 transition ${
                active
                  ? "border-[color:var(--t,#0A8A4B)] bg-white ring-4 ring-[color:var(--t,#0A8A4B)]/10"
                  : "border-transparent bg-[#F4F6F8]"
              }`}
              key={index}
            >
              {filled ? <span className="size-3.5 rounded-full bg-[#0F172A]" /> : null}
            </span>
          );
        })}
      </div>

      <div className="mx-auto grid max-w-[280px] grid-cols-3 gap-2">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].map((key) =>
          key === "" ? (
            <span key="blank" />
          ) : (
            <button
              aria-label={key === "back" ? "Delete" : key}
              className="flex h-14 items-center justify-center rounded-2xl text-[22px] font-semibold text-[#0F172A] transition hover:bg-[#F4F6F8] active:scale-95 active:bg-[#0A8A4B]/10 disabled:opacity-40"
              disabled={disabled}
              key={key}
              onClick={() => press(key)}
              type="button"
            >
              {key === "back" ? <Delete className="size-6 text-slate-500" /> : key}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
