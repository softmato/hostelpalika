"use client";

import { PAYMENT_WAYS } from "@hostel/shared/constants/payment-ways";
import { KeyRound, Plus, Shield, ShieldOff, UserPlus } from "@/components/icons";
import { memo, useCallback, useMemo, useState, type FormEvent } from "react";

import { EmptyState, Input as FormInput, LoadingRows } from "@/app/_components/shared-ui";
import { SectionPanes } from "@/components/section-panes";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useHostelWardens, type Warden } from "@/hooks/use-hostel-admin";
import { browserApi } from "@/lib/browser-api";
import {
  DEFAULT_WARDEN_PERMISSIONS,
  WARDEN_PERMISSION_KEYS,
  type WardenPermissionKey,
} from "@/lib/wardens/warden.validation";

import { useConfirm } from "./confirm-dialog";
import { field, optionalField } from "./hostel-admin-shared";
import {
  EmptyInline,
  InitialsAvatar,
  ListPager,
  PortalPageHeader,
  RoleButton,
  SoftBadge,
  statusToneFromLabel,
} from "./portal-dashboard-ui";

type CreateWardenResult = {
  accountCreated: boolean;
  accountUpgraded: boolean;
  temporaryPassword: string | null;
  warden: Warden;
};

const PERMISSION_LABELS: Record<WardenPermissionKey, string> = {
  approvePayments: "Approve claims",
  editHostelProfile: "Edit hostel profile",
  manageFeeSchedule: "Set fees & bill",
  manageFood: "Food menu",
  manageMaintenance: "Maintenance",
  manageNotices: "Notices",
  managePaymentProfile: PAYMENT_WAYS.manual.name,
  manageRooms: "Rooms & beds",
  manageStock: "Inventory",
  approveStockCount: "Approve counts",
  recordCash: "Record cash",
  recordExpenses: "Add expenses",
  // Shown inverted below: the chip reads "Bill photo needed" and is on while
  // this waiver is absent.
  expenseWithoutProof: "Bill photo needed",
  registerResidents: "Register residents",
  reversePayments: "Reverse & void",
  updateComplaints: "Update complaints",
  updateNightStatus: "Update night status",
  viewComplaints: "View complaints",
  viewPayments: "View payments",
  viewNightStatus: "View night status",
};

/** The permissions in four areas. */
const PERMISSION_GROUPS: { keys: WardenPermissionKey[]; title: string }[] = [
  { keys: ["registerResidents", "manageRooms", "editHostelProfile"], title: "Residents & rooms" },
  {
    keys: ["viewPayments", "approvePayments", "recordCash", "reversePayments", "manageFeeSchedule", "managePaymentProfile"],
    title: "Money",
  },
  {
    keys: ["manageFood", "manageNotices", "viewComplaints", "updateComplaints", "viewNightStatus", "updateNightStatus", "manageMaintenance"],
    title: "Daily work",
  },
  { keys: ["recordExpenses", "expenseWithoutProof", "manageStock", "approveStockCount"], title: "Spending & stock" },
];

/** Stored as a waiver, offered as a rule — on by default for every warden. */
const PROOF_WAIVER: WardenPermissionKey = "expenseWithoutProof";

/** Whether a permission chip reads "on". The proof waiver is shown inverted. */
function isOn(key: WardenPermissionKey, selected: Set<string>) {
  return key === PROOF_WAIVER ? !selected.has(key) : selected.has(key);
}

/**
 * Permissions under four area headings, one hairline row per feature: its name
 * on the left, an on/off switch on the right. "All" flips the whole area. Any
 * key added later that no area names lands in "Other", so nothing silently
 * disappears from the screen.
 */
function PermissionList({
  onToggle,
  selected,
}: {
  onToggle: (key: WardenPermissionKey, checked: boolean) => void;
  selected: Set<string>;
}) {
  const grouped = new Set(PERMISSION_GROUPS.flatMap((group) => group.keys));
  const other = WARDEN_PERMISSION_KEYS.filter((key) => !grouped.has(key));
  const groups = other.length > 0 ? [...PERMISSION_GROUPS, { keys: other, title: "Other" }] : PERMISSION_GROUPS;

  return (
    <div className="space-y-8">
      {groups.map((group) => {
        const onCount = group.keys.filter((key) => isOn(key, selected)).length;
        const allOn = onCount === group.keys.length;

        return (
          <section key={group.title}>
            <div className="flex items-center gap-2 border-b border-border pb-2">
              <h3 className="text-[14.5px] font-bold text-foreground">{group.title}</h3>
              <span className="flex-1 text-[12px] text-muted-foreground">
                {onCount} of {group.keys.length}
              </span>
              <button
                aria-label={`${allOn ? "Turn off" : "Turn on"} all: ${group.title}`}
                className="rounded-md px-2 py-1 text-[12px] font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={() => group.keys.forEach((key) => onToggle(key, key === PROOF_WAIVER ? allOn : !allOn))}
                type="button"
              >
                {allOn ? "None" : "All"}
              </button>
            </div>
            {group.keys.map((key) => {
              const on = isOn(key, selected);

              return (
                <label
                  className="flex cursor-pointer items-center justify-between gap-4 border-b border-border py-3.5 last:border-b-0"
                  key={key}
                >
                  <span className="text-[13.5px] font-medium text-foreground">{PERMISSION_LABELS[key]}</span>
                  <Switch
                    checked={on}
                    label={PERMISSION_LABELS[key]}
                    onChange={() => onToggle(key, key === PROOF_WAIVER ? on : !on)}
                  />
                </label>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

export const HostelAdminWardensPage = memo(function HostelAdminWardensPage() {
  const wardensResource = useHostelWardens();
  const { confirm, confirmDialog } = useConfirm();
  const { data, message: loadError, refreshAsync: refetch } = wardensResource;
  const isPending = wardensResource.state === "loading";
  const isError = wardensResource.state === "error";
  const wardens = useMemo(() => data?.wardens ?? [], [data]);

  const [selectedWardenId, setSelectedWardenId] = useState("");
  const [message, setMessage] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issuedPassword, setIssuedPassword] = useState("");
  const [formPermissions, setFormPermissions] = useState<Set<string>>(
    () => new Set(DEFAULT_WARDEN_PERMISSIONS),
  );
  // Draft edits for the detail panel, tagged with the warden they belong to so
  // switching the selected warden falls back to that warden's saved permissions
  // without a state-syncing effect.
  const [permissionDraft, setPermissionDraft] = useState<{
    perms: Set<string>;
    wardenId: string;
  } | null>(null);

  const selectedWarden =
    wardens.find((warden) => warden.id === selectedWardenId) ?? wardens[0];

  const editPermissions = useMemo(() => {
    if (permissionDraft && permissionDraft.wardenId === selectedWarden?.id) {
      return permissionDraft.perms;
    }
    return new Set<string>(selectedWarden?.permissions ?? []);
  }, [permissionDraft, selectedWarden]);

  const handleCreateWarden = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);

      setSaving(true);
      try {
        const result = await browserApi<CreateWardenResult>(
          "/api/v1/hostel-admin/wardens",
          {
            body: JSON.stringify({
              email: field(form, "email"),
              name: field(form, "name"),
              permissions: Array.from(formPermissions),
              phone: optionalField(form, "phone"),
            }),
            method: "POST",
          },
        );

        formElement.reset();
        setFormPermissions(new Set(DEFAULT_WARDEN_PERMISSIONS));
        setShowAddForm(false);
        setIssuedPassword(result.temporaryPassword ?? "");
        setMessage(
          result.accountCreated
            ? "Warden account created — credentials emailed."
            : result.accountUpgraded
              ? "Existing account upgraded to warden."
              : "Warden saved.",
        );
        await refetch();
        setSelectedWardenId(result.warden.id);
      } catch (submitError) {
        setMessage(
          submitError instanceof Error ? submitError.message : "Could not create warden.",
        );
      } finally {
        setSaving(false);
      }
    },
    [formPermissions, refetch],
  );

  const handleSavePermissions = useCallback(async () => {
    if (!selectedWarden) {
      return;
    }

    try {
      await browserApi(`/api/v1/hostel-admin/wardens/${selectedWarden.id}`, {
        body: JSON.stringify({ permissions: Array.from(editPermissions) }),
        method: "PATCH",
      });
      await refetch();
      setPermissionDraft(null);
      setMessage("Permissions updated.");
    } catch (submitError) {
      setMessage(
        submitError instanceof Error
          ? submitError.message
          : "Could not update permissions.",
      );
    }
  }, [editPermissions, refetch, selectedWarden]);

  const handleToggleStatus = useCallback(async () => {
    if (!selectedWarden) {
      return;
    }

    const reactivate = selectedWarden.status !== "ACTIVE";

    if (
      !reactivate &&
      !(await confirm({
        actionLabel: "Deactivate",
        description: `${selectedWarden.name} can no longer sign in to this hostel. You can reactivate them later.`,
        pin: true,
        title: "Deactivate this warden?",
        tone: "destructive",
      }))
    ) {
      return;
    }

    try {
      if (reactivate) {
        await browserApi(`/api/v1/hostel-admin/wardens/${selectedWarden.id}`, {
          body: JSON.stringify({ status: "ACTIVE" }),
          method: "PATCH",
        });
        setMessage("Warden reactivated.");
      } else {
        await browserApi(`/api/v1/hostel-admin/wardens/${selectedWarden.id}`, {
          method: "DELETE",
        });
        setMessage("Warden deactivated.");
      }
      await refetch();
    } catch (submitError) {
      setMessage(
        submitError instanceof Error
          ? submitError.message
          : "Could not update warden status.",
      );
    }
  }, [confirm, refetch, selectedWarden]);

  return (
    <div className="mx-auto max-w-[1448px] space-y-6">
      {confirmDialog}
      <PortalPageHeader
        actions={
          <RoleButton
            onClick={() => setShowAddForm(true)}
            tone="admin"
            type="button"
          >
            <Plus className="size-4" />
            Add Warden
          </RoleButton>
        }
        description="Who helps run the hostel, and what each of them can do."
        title="Wardens"
      />

      {message ? (
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm">
          {message}
        </div>
      ) : null}

      {issuedPassword ? (
        <div className="rounded-xl border border-role-admin/30 bg-role-admin-soft/50 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <KeyRound className="size-4" /> Temporary password
          </p>
          <p className="mt-2 font-mono text-lg font-bold tracking-wide text-role-admin">
            {issuedPassword}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Share this securely if the warden did not receive the email. They will be
            asked to change it on first login.
          </p>
        </div>
      ) : null}

      <Dialog onOpenChange={setShowAddForm} open={showAddForm}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Add a warden</DialogTitle>
            <DialogDescription>An existing account is upgraded in place, never duplicated.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={handleCreateWarden}>
            <div className="grid gap-3 md:grid-cols-2">
              <FormInput label="Full name" name="name" required />
              <FormInput label="Email" name="email" required type="email" />
              <FormInput label="Phone" name="phone" />
            </div>
            <div>
              <PermissionList
                onToggle={(key, checked) =>
                  setFormPermissions((current) => {
                    const next = new Set(current);
                    if (checked) {
                      next.add(key);
                    } else {
                      next.delete(key);
                    }
                    return next;
                  })
                }
                selected={formPermissions}
              />
            </div>
            <div className="flex justify-end">
              <RoleButton loading={saving} tone="admin" type="submit">
                {saving ? null : <UserPlus className="size-4" />}
                Save warden
              </RoleButton>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {isPending ? <LoadingRows /> : null}
      {isError ? <EmptyState label={loadError || "Wardens could not be loaded."} /> : null}
      {!isPending && !isError && !selectedWarden ? <EmptyInline label="No wardens yet. Add your first warden." /> : null}

      {!isPending && !isError && selectedWarden ? (
        <SectionPanes
          chosen={selectedWarden.id}
          footer={
            wardensResource.pagination && wardensResource.pagination.totalPages > 1 ? (
              <ListPager
                onPageChange={wardensResource.setPage}
                page={wardensResource.pagination.page}
                pageSize={wardensResource.pagination.pageSize}
                tone="admin"
                total={wardensResource.pagination.total}
                unit="wardens"
              />
            ) : null
          }
          onChoose={setSelectedWardenId}
          sections={wardens.map((warden) => ({
            group: 0,
            hint: warden.status === "ACTIVE" ? `${warden.permissions.length}/${WARDEN_PERMISSION_KEYS.length}` : "Off",
            id: warden.id,
            keywords: `${warden.email ?? ""} ${warden.phone ?? ""}`,
            label: warden.name,
            mark: <InitialsAvatar name={warden.name} size="sm" tone="admin" />,
          }))}
        >
          <div className="animate-page-in max-w-3xl space-y-8" key={selectedWarden.id}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate font-heading text-[17px] font-bold tracking-tight text-foreground">
                    {selectedWarden.name}
                  </h2>
                  <SoftBadge tone={statusToneFromLabel(selectedWarden.status)}>
                    {selectedWarden.status.replaceAll("_", " ")}
                  </SoftBadge>
                </div>
                <p className="truncate text-[12.5px] text-muted-foreground">
                  {selectedWarden.email || selectedWarden.phone || "—"}
                </p>
              </div>
              <Button className="gap-2 rounded-lg" onClick={handleToggleStatus} type="button" variant="outline">
                <ShieldOff className="size-4" />
                {selectedWarden.status === "ACTIVE" ? "Deactivate" : "Reactivate"}
              </Button>
            </div>

            <PermissionList
              onToggle={(key, checked) =>
                // Built on the latest draft: "All" calls this once per key.
                setPermissionDraft((draft) => {
                  const next = new Set(draft?.wardenId === selectedWarden.id ? draft.perms : selectedWarden.permissions);
                  if (checked) {
                    next.add(key);
                  } else {
                    next.delete(key);
                  }
                  return { perms: next, wardenId: selectedWarden.id };
                })
              }
              selected={editPermissions}
            />

            {permissionDraft?.wardenId === selectedWarden.id ? (
              <div className="sticky bottom-0 flex items-center justify-between gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 backdrop-blur">
                <p className="text-[12.5px] text-muted-foreground">Not saved yet</p>
                <div className="flex gap-2">
                  <Button className="rounded-lg" onClick={() => setPermissionDraft(null)} type="button" variant="outline">
                    Discard
                  </Button>
                  <RoleButton onClick={handleSavePermissions} tone="admin" type="button">
                    <Shield className="size-4" />
                    Save
                  </RoleButton>
                </div>
              </div>
            ) : null}
          </div>
        </SectionPanes>
      ) : null}
    </div>
  );
});
