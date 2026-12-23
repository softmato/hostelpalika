"use client";

import { useEffect, useRef, useState } from "react";

import { Glyph } from "@/components/glyph";
import { Button } from "@/components/ui/button";
import { toast } from "@/stores/toast-store";

/** The server caps a voice note at two minutes in the app; the web stops itself at the same mark. */
const LIMIT_SECONDS = 120;

const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Record, listen, remove. Hands back a File; the form uploads it when it is sent. */
export function VoiceRecorder({ onChange }: { onChange: (file: File | null) => void }) {
  const recorder = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  // Leaving the form lets go of the microphone.
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((track) => track.stop()), []);

  useEffect(() => {
    if (!recording) return;

    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    const limit = window.setTimeout(() => recorder.current?.stop(), LIMIT_SECONDS * 1000);

    return () => {
      window.clearInterval(timer);
      window.clearTimeout(limit);
    };
  }, [recording]);

  async function start() {
    // Safari records MP4, everything else WebM; the server takes both.
    const type = ["audio/webm", "audio/mp4"].find((mime) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime));

    if (!type) return void toast.error("This browser cannot record. Write it instead.");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream, { mimeType: type });

      next.ondataavailable = (event) => chunks.push(event.data);
      next.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);

        const file = new File(chunks, `voice-note.${type === "audio/webm" ? "webm" : "m4a"}`, { type });

        setUrl(URL.createObjectURL(file));
        onChange(file);
      };
      recorder.current = next;
      setSeconds(0);
      setRecording(true);
      next.start();
    } catch {
      toast.error({ description: "Allow the microphone for this site, or write it instead.", title: "Cannot record" });
    }
  }

  if (url) {
    return (
      <div className="flex items-center gap-2">
        <audio className="h-10 min-w-0 flex-1" controls src={url} />
        <Button
          onClick={() => {
            setUrl(null);
            onChange(null);
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          Remove
        </Button>
      </div>
    );
  }

  return (
    <Button
      aria-live="polite"
      className="h-11 w-full gap-2"
      onClick={() => (recording ? recorder.current?.stop() : void start())}
      type="button"
      variant="outline"
    >
      <Glyph className={recording ? "size-4 text-destructive" : "size-4"} name={recording ? "stop" : "mic"} variant={recording ? "solid" : "line"} />
      {recording ? `Stop · ${time(seconds)}` : "Say it instead"}
    </Button>
  );
}
