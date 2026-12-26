"use client";

import { type MotionValue, useScroll, useSpring } from "framer-motion";
import { type RefObject, useEffect } from "react";

type Offset = NonNullable<Parameters<typeof useScroll>[0]>["offset"];

/** Scroll progress that glides after the wheel instead of stepping with it. */
export function useScrub(target: RefObject<HTMLElement | null>, offset: Offset): MotionValue<number> {
  const { scrollYProgress } = useScroll({ offset, target });
  return useSpring(scrollYProgress, { damping: 34, mass: 0.35, restDelta: 0.0004, stiffness: 190 });
}

/**
 * Marks each section or piece as seen once, and its entrance (`globals.css`) plays. Its pictures are
 * asked for a screen and a half before that: one cut off by its card, or in a closed step, would
 * otherwise start loading only once it shows, and come up empty.
 */
export function Arrivals() {
  useEffect(() => {
    const near = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          for (const image of target.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')) image.loading = "eager";
          near.unobserve(target);
        }
      },
      { rootMargin: "150% 0px" },
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          (target as HTMLElement).dataset.seen = "";
          observer.unobserve(target);
        }
      },
      { rootMargin: "0px 0px -28% 0px" },
    );
    for (const section of document.querySelectorAll(".home-screen, .arrive")) observer.observe(section);
    for (const section of document.querySelectorAll(".home-screen, .home-journey, .arrive")) near.observe(section);
    return () => {
      observer.disconnect();
      near.disconnect();
    };
  }, []);
  return null;
}
