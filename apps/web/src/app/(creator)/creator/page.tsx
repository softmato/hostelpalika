import { redirect } from "next/navigation";

import { serverApi } from "@/lib/server-api";

import type { CreatorBoard } from "@/app/c/[code]/creator-dashboard";

/** A creator's landing after sign-in: their own page, `/c/username`. */
export default async function CreatorLanding() {
  const board = await serverApi<CreatorBoard>("/api/v1/creator", { session: true }).catch(() => null);

  if (!board) {
    redirect("/login?next=/creator");
  }

  redirect(`/c/${encodeURIComponent(board.account.username || board.code?.code || "")}`);
}
