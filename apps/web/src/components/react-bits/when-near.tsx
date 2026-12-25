"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Makes a moving background while the page rests, or once it is about to be seen: building its
 * shader holds the page up, which nobody notices when nothing moves.
 */
export function WhenNear({ children, className }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), { rootMargin: "300px" });
    if (box.current) watch.observe(box.current);
    let later: ReturnType<typeof setTimeout>;
    const rest = () => {
      // Not while the page still opens (`native-intro.tsx`). Safari has no idle callback, and waits for `near`.
      if (document.documentElement.dataset.nativeIntro) later = setTimeout(rest, 500);
      else later = setTimeout(() => window.requestIdleCallback?.(() => setNear(true)), 300);
    };
    rest();
    return () => {
      clearTimeout(later);
      watch.disconnect();
    };
  }, []);

  return (
    <div aria-hidden className={className} ref={box}>
      {near ? <div className="size-full motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700">{children}</div> : null}
    </div>
  );
}
