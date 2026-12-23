"use client";

import { useState } from "react";

import type { GuideVideo } from "@hostel/shared/guide/guide";

/**
 * The chapter's YouTube video, played in place. The guide is every chapter on one
 * page, so each shows its thumbnail until tapped: one YouTube player per video
 * watched, not one per chapter scrolled past.
 */
export function GuideVideoPlayer({ title, video }: { title: string; video: Pick<GuideVideo, "id" | "start"> }) {
  const [playing, setPlaying] = useState(false);
  const start = video.start ? `&start=${video.start}` : "";

  return (
    <div className="relative aspect-video overflow-hidden rounded-2xl border border-border bg-black">
      {playing ? (
        <iframe
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          className="absolute inset-0 size-full"
          src={`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0&playsinline=1${start}`}
          title={title}
        />
      ) : (
        <button aria-label={`Play video: ${title}`} className="group absolute inset-0" onClick={() => setPlaying(true)} type="button">
          {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail host */}
          <img alt="" className="size-full object-cover" loading="lazy" src={`https://i.ytimg.com/vi/${video.id}/maxresdefault.jpg`} />
          <span className="absolute left-1/2 top-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform group-hover:scale-105">
            <svg aria-hidden className="ml-1 size-7" fill="currentColor" viewBox="0 0 24 24">
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
          </span>
        </button>
      )}
    </div>
  );
}
