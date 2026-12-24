import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

/** A file of this app, or null. `next dev`, `next build` and a Vercel function run in apps/web; vitest may run a level up. */
export async function readAppFile(...segments: string[]) {
  // The ignore comments stop the tracer treating the whole repo as this route's
  // dependencies; the folders it really reads come from outputFileTracingIncludes.
  const roots = [
    /*turbopackIgnore: true*/ process.cwd(),
    path.join(/*turbopackIgnore: true*/ process.cwd(), "apps", "web"),
  ];

  for (const dir of roots) {
    try {
      return await readFile(path.join(/*turbopackIgnore: true*/ dir, ...segments));
    } catch {
      // Try the next root.
    }
  }

  return null;
}
