"use client";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { clientOrigin } from "@hostel/shared/brand/our-hosts";
import { formatHostelDateTime } from "@hostel/shared/calendar/bs";
import { useEffect, useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { DetailField } from "@/app/_components/portal-dashboard-ui";
import { TextArea } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiUrl } from "@/lib/api-url";
import { fingerprintOf, keyFromKit, kitQrText, makeKit, openBackup, type OpenedBackup, type RecoveryKit } from "@/lib/backup-kit";
import { browserApi } from "@/lib/browser-api";
import { toast } from "@/stores/toast-store";

const ENDPOINT = "/api/v1/hostel-admin/backup";

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : undefined);

/** Makes the recovery key here, shows it once, and sends only the public half once it is on paper. */
export function BackupKitButton({ hasKey, onSaved }: { hasKey: boolean; onSaved: () => Promise<unknown> }) {
  const { confirm, confirmDialog } = useConfirm();
  const [kit, setKit] = useState<RecoveryKit | null>(null);
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!kit) return;

    let live = true;

    void import("qrcode").then(({ toDataURL }) =>
      toDataURL(kitQrText(kit.code), { margin: 2, width: 440 }).then((data) => live && setQr(data)),
    );

    return () => {
      live = false;
    };
  }, [kit]);

  async function start() {
    if (
      hasKey &&
      !(await confirm({
        actionLabel: "Make a new key",
        description: "Backups made so far still need the old recovery kit. New backups will need the new one.",
        title: "Replace the recovery key?",
        tone: "destructive",
      }))
    )
      return;

    setQr("");
    setKit(makeKit());
  }

  async function save() {
    if (!kit) return;
    setBusy(true);
    try {
      await browserApi(`${ENDPOINT}/key`, { body: JSON.stringify({ publicKey: kit.publicKey }), method: "PUT" });
      await browserApi(`${ENDPOINT}/key`, { body: JSON.stringify({ fingerprint: kit.fingerprint }), method: "POST" });
      kit.secretKey.fill(0);
      setKit(null);
      toast.success({ description: `Key ${kit.fingerprint}`, title: "Recovery key saved" });
      await onSaved();
    } catch (error) {
      toast.error({ description: reasonOf(error), title: "Could not save the key" });
    } finally {
      setBusy(false);
    }
  }

  function print() {
    if (!kit) return;

    const title = clientOrigin() ? "Recovery kit" : `${PLATFORM_NAME} recovery kit`;

    const page = window.open("", "_blank", "width=720,height=900");

    if (!page) return void toast.error("Allow pop-ups to print the kit, or write the code down.");

    const cells = kit.code
      .split(" ")
      .map((group, index) => `<div><small>${index + 1}</small><b>${group}</b></div>`)
      .join("");

    page.document.write(`<!doctype html><meta charset="utf-8"><title>${title}</title><style>
body{font-family:sans-serif;color:#000;margin:32px}h1{font-size:20px;margin:0 0 4px}p{margin:2px 0;font-size:13px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:20px 0}.grid div{border:1px solid #000;border-radius:6px;padding:6px;text-align:center}
small{display:block;font-size:10px}b{font-family:monospace;font-size:18px;letter-spacing:2px}img{display:block;margin:0 auto;width:240px}
</style><h1>${title}</h1><p>Key ${kit.fingerprint}</p><p>Opens every backup made with this key. Keep it like a house key.</p>
<div class="grid">${cells}</div>${qr ? `<img alt="" src="${qr}">` : ""}`);
    page.document.close();
    page.focus();
    page.print();
  }

  return (
    <>
      {confirmDialog}
      <Button className="h-10 rounded-xl" onClick={() => void start()} type="button" variant="outline">
        {hasKey ? "Replace recovery key" : "Set up recovery key"}
      </Button>
      <Dialog onOpenChange={(open) => (open ? undefined : setKit(null))} open={kit !== null}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Recovery kit</DialogTitle>
            <DialogDescription>Shown once. Without it, nobody can open your backups, not even us.</DialogDescription>
          </DialogHeader>
          {kit ? (
            <>
              <ol className="grid grid-cols-4 gap-2">
                {kit.code.split(" ").map((group, index) => (
                  <li className="rounded-lg bg-muted py-2 text-center" key={index}>
                    <span className="block text-[11px] text-muted-foreground">{index + 1}</span>
                    <span className="font-mono text-[15px] font-semibold tracking-wider">{group}</span>
                  </li>
                ))}
              </ol>
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img alt="The same recovery code as a QR" className="mx-auto size-44 rounded-lg bg-white" src={qr} />
              ) : (
                <div className="mx-auto size-44 animate-pulse rounded-lg bg-muted" />
              )}
              <p className="text-center text-[12.5px] text-muted-foreground">Key {kit.fingerprint}</p>
            </>
          ) : null}
          <DialogFooter>
            <Button onClick={print} type="button" variant="outline">
              Print
            </Button>
            <Button disabled={busy} onClick={() => void save()} type="button">
              {busy ? "Saving…" : "I have it on paper"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export type RestorableRun = { createdAt: string; id: string; keyFingerprint: string | null; sha512: string | null };

/** Type the code → open the file in this browser → see what is in it → add the missing rows back. */
export function RestoreDialog({ hostelId, onClose, run }: { hostelId: string; onClose: () => void; run: RestorableRun }) {
  const { confirm, confirmDialog } = useConfirm();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [busy, setBusy] = useState("");
  const counts = Object.entries(opened?.counts ?? {}).filter(([, count]) => count > 0);

  async function open() {
    const key = keyFromKit(code);

    if (!key) return setError("That code is not right. Check each group against your kit.");
    if (run.keyFingerprint && fingerprintOf(key) !== run.keyFingerprint) {
      return setError(`Wrong recovery key. This backup needs key ${run.keyFingerprint}.`);
    }

    setError("");
    setBusy("Opening…");
    try {
      const response = await fetch(apiUrl(`${ENDPOINT}/runs/${run.id}/file`), { credentials: "include" });

      if (!response.ok) throw new Error("The backup could not be downloaded from your Drive.");
      setOpened(openBackup(new Uint8Array(await response.arrayBuffer()), { hostelId, sha512: run.sha512 }, key));
    } catch (cause) {
      setError(reasonOf(cause) ?? "The backup could not be opened.");
    } finally {
      key.fill(0);
      setBusy("");
    }
  }

  async function restore() {
    if (
      !opened ||
      !(await confirm({
        actionLabel: "Restore",
        description: "Rows missing now are added back. Rows that still exist are left as they are; nothing is deleted.",
        title: "Restore from this backup?",
      }))
    )
      return;

    let added = 0;
    let refused = 0;

    setError("");
    try {
      for (const [index, chunk] of opened.chunks.entries()) {
        setBusy(`Restoring ${index + 1} of ${opened.chunks.length}`);

        const result = await browserApi<{ added: number; refused: number }>(`${ENDPOINT}/restore`, {
          body: JSON.stringify({ ...chunk, runId: run.id }),
          method: "POST",
        });

        added += result.added;
        refused += result.refused;
      }

      toast.success({ description: `${added} rows added back${refused ? ` · ${refused} not added` : ""}`, title: "Restore finished" });
      onClose();
    } catch (cause) {
      setError(`${added} rows were added before it stopped: ${reasonOf(cause) ?? "try again."}`);
      setBusy("");
    }
  }

  return (
    <>
      {confirmDialog}
      <Dialog onOpenChange={(next) => (next || busy ? undefined : onClose())} open>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Restore</DialogTitle>
            <DialogDescription>
              Backup of {formatHostelDateTime(run.createdAt)}
              {run.keyFingerprint ? ` · needs key ${run.keyFingerprint}` : ""}
            </DialogDescription>
          </DialogHeader>
          {opened ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {counts.map(([name, count]) => (
                <DetailField key={name} label={name} value={String(count)} />
              ))}
            </div>
          ) : (
            <TextArea
              label="Recovery code"
              name="code"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="14 groups of 4"
              value={code}
            />
          )}
          {error ? (
            <p className="text-[13px] text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            {opened ? (
              <Button disabled={Boolean(busy)} onClick={() => void restore()} type="button">
                {busy || "Restore missing rows"}
              </Button>
            ) : (
              <Button disabled={Boolean(busy) || code.replace(/\s/g, "").length < 56} onClick={() => void open()} type="button">
                {busy || "Open the backup"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
