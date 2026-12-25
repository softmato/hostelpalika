"use client";

import { type NativePackage, nativePackageFile, readNativePackageFile } from "@hostel/shared/plans/native-brand";
import { useState } from "react";

import { Upload } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Longer than any package, and too short to slow the page: a file above it is not one of ours. */
const FILE_MAX = 10_000;

/** A file picked in Settings, on its way to this page. */
const CARRIED = "hostelpalika:native-package";
export function carryPackage(pkg: NativePackage) {
  try {
    window.sessionStorage.setItem(CARRIED, nativePackageFile(pkg).text);
  } catch {
    // Storage is blocked: the page opens with the hostel's own, and takes the file there.
  }
}
export function carriedPackage() {
  try {
    return readNativePackageFile(window.sessionStorage.getItem(CARRIED) ?? "");
  } catch {
    return null;
  }
}

/** Takes the file the public page gives. Anything else is refused, and nothing in it is used. */
export function UploadPackage({ className, onRead, size }: { className?: string; onRead: (pkg: NativePackage) => void; size?: "sm" }) {
  const [wrong, setWrong] = useState(false);

  return (
    <div>
      <label className={cn(buttonVariants({ size, variant: "outline" }), "cursor-pointer has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50", className)}>
        <Upload className="size-4" /> Upload package file
        <input
          accept=".json,application/json"
          className="sr-only"
          onChange={async (event) => {
            const input = event.target, file = input.files?.[0];
            if (!file) return;
            const pkg = file.size > FILE_MAX ? null : readNativePackageFile(await file.text());
            input.value = ""; // the same file can be picked again
            setWrong(!pkg);
            if (pkg) onRead(pkg);
          }}
          type="file"
        />
      </label>
      {wrong ? <p className="mt-2 text-[13.5px] text-destructive" role="alert">This is not a package file.</p> : null}
    </div>
  );
}

/** Read once: opened again, the page starts from what is saved. */
export function dropCarried() {
  try {
    window.sessionStorage.removeItem(CARRIED);
  } catch {}
}
