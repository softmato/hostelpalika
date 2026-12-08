import { useEffect } from "react";

let guards = 0;

/** True while any screen holds unsaved work; `auto-update.ts` never reloads over it. */
export const hasUnsavedWork = () => guards > 0;

/** `@/lib/unload-guard` for the installable web app: the browser's own "Leave site?". */
export function useUnloadGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    guards += 1;
    window.addEventListener("beforeunload", protect);
    return () => {
      guards -= 1;
      window.removeEventListener("beforeunload", protect);
    };
  }, [active]);
}
