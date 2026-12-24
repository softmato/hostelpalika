import { openTheirs } from "@hostel/brand/move";

import type * as Native from "@/lib/open-portal";

/** `@/lib/open-portal` for the installable web app: the same app at their address, still signed in. */
export const openPortal: typeof Native.openPortal = async (host) => openTheirs(host, { app: true });
