import { type PermissionResponse, PermissionStatus } from "expo-camera";
import { useCallback, useEffect, useState } from "react";

import { APP_NAME } from "@/constants/branding";
import { toastError } from "@/lib/toast";

/**
 * `expo-camera` for the installable web app, with its permission hook replaced.
 *
 * Expo's hook fails on an iPhone in three ways. Tapping "Allow camera" opened a
 * stream, closed it and left the scanner to open a second one with no tap behind
 * it. A refusal came back as "denied, ask again", so the button did nothing from
 * then on and never said why. And Safari answers "prompt" to a permission query
 * even after a yes, so every scanner asked again.
 *
 * So the stream the tap opened is kept for the scanner, a refusal says where to
 * undo it, and a yes is remembered until the app is closed.
 */
export { CameraView } from "expo-camera";

/** How long a stream opened by the tap waits for a scanner to take it. */
const HOLD_MS = 3000;

let allowed = false;
let held: { stream: MediaStream; timer: ReturnType<typeof setTimeout> } | null = null;

/** The rear camera: the stream the tap just opened, or a new one. Says why when it cannot. */
export async function openCamera(): Promise<MediaStream> {
  if (held) {
    const { stream, timer } = held;
    clearTimeout(timer);
    held = null;

    if (stream.getVideoTracks()[0]?.readyState === "live") return stream;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, height: { ideal: 1080 }, width: { ideal: 1920 } },
    });

    allowed = true;
    return stream;
  } catch (error) {
    explain(error);
    throw error;
  }
}

function explain(error: unknown) {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  const iPhone =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  if (name === "NotAllowedError") {
    allowed = false;
    toastError(
      "Camera is blocked",
      iPhone
        ? `Open Settings › Apps › Safari › Camera and choose Allow. Then close ${APP_NAME} fully and open it again.`
        : `Allow the camera for ${APP_NAME} in your browser's site settings, then try again.`,
    );
  } else if (name === "NotReadableError" || name === "AbortError") {
    toastError("Camera is busy", "Close other apps using the camera, then try again.");
  } else if (name === "NotFoundError") {
    toastError("No camera found", "This device has no camera the browser can use.");
  } else {
    toastError("Camera did not open", "Update your browser or phone, then try again.");
  }
}

/** `canAskAgain` stays true: a web page cannot open the phone's Settings, so the button always asks. */
function answer(status: PermissionStatus): PermissionResponse {
  return { canAskAgain: true, expires: "never", granted: status === PermissionStatus.GRANTED, status };
}

async function current() {
  if (allowed) return answer(PermissionStatus.GRANTED);

  try {
    const { state } = await navigator.permissions.query({ name: "camera" as PermissionName });

    if (state === "granted") return answer(PermissionStatus.GRANTED);
    if (state === "denied") return answer(PermissionStatus.DENIED);
  } catch {
    // Older Safari and Firefox cannot be asked about the camera.
  }

  return answer(PermissionStatus.UNDETERMINED);
}

export function useCameraPermissions() {
  const [permission, setPermission] = useState<PermissionResponse | null>(null);

  const get = useCallback(async () => {
    const next = await current();
    setPermission(next);
    return next;
  }, []);

  const request = useCallback(async () => {
    let next: PermissionResponse;

    try {
      const stream = await openCamera();
      const stop = () => {
        stream.getTracks().forEach((track) => track.stop());
        held = null;
      };

      held = { stream, timer: setTimeout(stop, HOLD_MS) };
      next = answer(PermissionStatus.GRANTED);
    } catch {
      next = answer(PermissionStatus.DENIED);
    }

    setPermission(next);
    return next;
  }, []);

  useEffect(() => {
    void current().then(setPermission);
  }, []);

  return [permission, request, get] as const;
}
