"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { Download, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { apiUrl } from "@/lib/api-url";
import { workspaceSlug } from "@/lib/browser-api";

/**
 * The app-wide document viewer: a bill or receipt opens here instead of
 * downloading, with Download inside for whoever wants the file. Mounted once
 * at the root (`app/layout.tsx`); any screen calls {@link openDocument}.
 */

export type ViewerDocument = {
  /** The saved file's name, `.pdf` included. */
  fileName: string;
  title: string;
  /** Our own route: fetched with the session and the branch, like `browserApi`. */
  url: string;
};

let current: ViewerDocument | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function openDocument(doc: ViewerDocument) {
  current = doc;
  emit();
}

export function closeDocument() {
  current = null;
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function DocumentViewer() {
  const doc = useSyncExternalStore(subscribe, () => current, () => null);
  if (!doc || typeof document === "undefined") return null;
  // Keyed: a new document starts with fresh state.
  return <DocumentPane doc={doc} key={doc.url} />;
}

function DocumentPane({ doc }: { doc: ViewerDocument }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let url: string | null = null;
    let live = true;
    void (async () => {
      const slug = workspaceSlug();
      const response = await fetch(apiUrl(doc.url), {
        credentials: "include",
        headers: slug ? { "x-hostel-id": decodeURIComponent(slug) } : undefined,
      }).catch(() => null);
      if (!live) return;
      if (!response?.ok) {
        setFailed(true);
        return;
      }
      url = URL.createObjectURL(await response.blob());
      if (live) setSrc(url);
    })();

    const onKey = (event: KeyboardEvent) => event.key === "Escape" && closeDocument();
    window.addEventListener("keydown", onKey);

    return () => {
      live = false;
      window.removeEventListener("keydown", onKey);
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc]);

  return createPortal(
    <div aria-label={doc.title} aria-modal className="fixed inset-0 z-[80] flex flex-col bg-black/80" role="dialog">
      <div className="flex items-center gap-2 px-4 py-3 text-white">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{doc.title}</p>
        <Button asChild={Boolean(src)} disabled={!src} size="sm" variant="secondary">
          {src ? (
            <a download={doc.fileName} href={src}>
              <Download className="size-4" />
              Download
            </a>
          ) : (
            <span>
              <Download className="size-4" />
              Download
            </span>
          )}
        </Button>
        <button
          aria-label="Close"
          className="grid size-9 place-items-center rounded-full text-white hover:bg-white/10"
          onClick={closeDocument}
          type="button"
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="mx-auto w-full max-w-4xl flex-1 px-3 pb-3" onClick={(event) => event.target === event.currentTarget && closeDocument()}>
        {src ? (
          <iframe className="size-full rounded-lg bg-white" src={`${src}#toolbar=0&navpanes=0&view=FitH`} title={doc.title} />
        ) : (
          <div className="grid size-full place-items-center rounded-lg bg-white/5 text-sm text-white/80">
            {failed ? "Could not open this document." : <div className="size-full animate-pulse rounded-lg bg-white/10" />}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
