"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import { Pause, Play } from "@/components/icons";
import { cn } from "@/lib/utils";

export const STUDIO_POSTER = "/home/studio-poster.webp";

/**
 * Eight silent seconds, in a loop: the app, a reminder and a receipt on a studio table.
 * It is a still picture until `on`; then it plays while it is on the screen, and when
 * `on` goes away the still picture fades back over it. With reduced motion only the button starts it.
 */
export function HomeStudioFilm({ on, quiet = false }: { on: boolean; /** No button: a preview, not the film itself. */ quiet?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const stopped = useRef(false);

  useEffect(() => {
    stopped.current = matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);

  useEffect(() => {
    const film = ref.current;
    if (!film || !on) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) film.pause();
      else if (!stopped.current) void film.play().catch(() => {});
    });
    observer.observe(film);
    return () => {
      observer.disconnect();
      film.pause();
    };
  }, [on]);

  const toggle = () => {
    const film = ref.current;
    if (!film) return;
    stopped.current = !film.paused;
    if (film.paused) void film.play().catch(() => {});
    else film.pause();
  };

  return (
    <div className="group relative overflow-hidden rounded-3xl bg-white">
      <video
        aria-hidden={quiet || undefined}
        aria-label="The app on a phone, a resident being added, a rent reminder arriving and a certified receipt, filmed on a white studio table"
        className="block aspect-[4/3] w-full"
        height={960}
        loop
        muted
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        playsInline
        poster={STUDIO_POSTER}
        preload="none"
        ref={ref}
        src="/home/studio.mp4"
        width={1280}
      />
      <Image
        alt=""
        className={cn("pointer-events-none absolute inset-0 size-full transition-opacity duration-500 ease-out", on ? "opacity-0" : "opacity-100")}
        height={960}
        sizes="(min-width: 1024px) 46vw, 92vw"
        src={STUDIO_POSTER}
        width={1280}
      />
      {quiet ? null : (
        <button
          aria-label={playing ? "Pause the film" : "Play the film"}
          className="absolute bottom-3 right-3 flex size-11 cursor-pointer items-center justify-center rounded-full bg-white/80 text-neutral-900 backdrop-blur transition hover:bg-white focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:outline-2 focus-visible:outline-brand-teal"
          onClick={toggle}
          type="button"
        >
          {playing ? <Pause aria-hidden className="size-5" /> : <Play aria-hidden className="size-5" />}
        </button>
      )}
    </div>
  );
}
