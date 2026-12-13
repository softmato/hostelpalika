import type { ImageSource } from "expo-image";
import { useEffect, useState } from "react";

import { isPrivateFile, privateFileLink } from "./private-file";

type UseHeaders = (
  source: ImageSource | null | undefined,
  cachePolicy: unknown,
  onError?: (((event: { source: ImageSource }) => void) | undefined)[],
) => ImageSource | null | undefined;

// `require`, so the type check does not walk into the library's own sources.
const original = require("../node_modules/expo-image/src/web/hooks") as {
  useHeaders: UseHeaders;
  useImageHashes: unknown;
};

export const { useImageHashes } = original;

/**
 * `expo-image`'s loader for a source with headers, for its web build only. A
 * private file is drawn from its storage link (`private-file.ts`); anything else
 * goes through the original.
 */
export const useHeaders: UseHeaders = (source, cachePolicy, onError) => {
  const uri = source?.uri;
  const ours = isPrivateFile(uri, source?.headers);
  const token = source?.headers?.Authorization;
  const [link, setLink] = useState<{ from: string; to: string } | null>(null);
  const other = original.useHeaders(ours ? null : source, cachePolicy, onError);

  useEffect(() => {
    if (!ours) return;

    let live = true;

    privateFileLink(uri, source?.headers)
      .then((to) => live && setLink({ from: uri, to }))
      .catch(() => live && onError?.forEach((report) => report?.({ source: source! })));

    return () => {
      live = false;
    };
    // The URL and the token decide the link; `source` is a new object every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ours, token, uri]);

  if (!ours) return other;

  return link?.from === uri ? { ...source, headers: undefined, uri: link.to } : null;
};
