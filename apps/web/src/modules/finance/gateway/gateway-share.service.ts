import { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { type HostelPhoto, resolveHostelPhotos } from "@/lib/hostel-photos";
import { Role } from "@/lib/roles";
import { inTransaction } from "@/lib/transaction";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { FinanceServiceError } from "@/modules/finance/finance.errors";
import { notifyGatewayChanged } from "@/modules/finance/finance-notify";
import {
  isGatewayPayable,
  putSecret,
  readSecret,
  type SecretPurpose,
} from "@/modules/finance/gateway/secret-store";
import { HostelModel } from "@hostel/db/models/Hostel";
import {
  findGateway,
  type GatewayConfig,
  type GatewayProviderName,
  HostelPaymentProfileModel,
} from "@hostel/db/models/HostelPaymentProfile";

/**
 * One Fonepay for several branches; the Go server's `gatewayshare.go`.
 *
 * An owner whose branches bank into one account has one terminal, one login and
 * one key registered with the bank, and the private key is never shown, so the
 * server carries it across. The sharing branch holds a sealed copy marked
 * `sharedFrom`, so checkout, health and settlement read it like any other setup.
 * The source is the only place it is edited: every save there is copied on,
 * on/off included, and the sharing branch can only stop sharing.
 */

type HostelId = Types.ObjectId | string;
type ProfileRow = { gateways?: GatewayConfig[]; hostelId: Types.ObjectId };

export type GatewaySharingView = {
  /** Whose Fonepay this branch uses, or null when it has its own (or none). */
  from: { coverUrl: string | null; id: string; name: string } | null;
  /** The owner's other branches whose own Fonepay is taking payments. */
  sources: { coverUrl: string | null; id: string; merchantCode: string | null; name: string; usedBy: string[] }[];
  /** Branches using this one's. */
  usedBy: string[];
};

const FONEPAY = "FONEPAY" as const;
const COPIED: SecretPurpose[] = ["GATEWAY_SECRET", "GATEWAY_USERNAME", "GATEWAY_PASSWORD"];

/** An owner's own hostels, not only the one the request is narrowed to. Nobody else has any. */
export function shareReach(principal: ApiPrincipal): string[] {
  if (principal.role !== Role.HOSTEL_ADMIN || principal.temporaryCredentialId) return [];

  return (principal.allHostelIds ?? principal.hostelIds).filter((id) => Types.ObjectId.isValid(id));
}

const sharedWith = (source: HostelId) => ({
  gateways: { $elemMatch: { provider: FONEPAY, sharedFrom: new Types.ObjectId(String(source)) } },
});

function profiles(filter: Record<string, unknown>): Promise<ProfileRow[]> {
  return HostelPaymentProfileModel.find(filter)
    .select("gateways hostelId")
    .sort({ _id: 1 })
    .lean<ProfileRow[]>();
}

export async function sharingBranches(source: HostelId): Promise<Types.ObjectId[]> {
  return (await profiles(sharedWith(source))).map((row) => row.hostelId);
}

/**
 * Refuses a change to `source`'s Fonepay by somebody who does not run every branch
 * using it: the change is copied on, so a warden trusted with one branch's payments
 * could send another branch's rent to their own account.
 */
export async function assertReachesSharingBranches(source: HostelId, principal: ApiPrincipal): Promise<void> {
  const reach = shareReach(principal);
  const live = await branchFaces(await sharingBranches(source));

  if ([...live.keys()].some((id) => !reach.includes(id))) {
    throw new FinanceServiceError(
      "Other branches take payments through this Fonepay, so only the owner of all of them can change it.",
      "GATEWAY_SHARED",
    );
  }
}

/** What each hostel is called next to its siblings, and its first exterior photo; deleted ones are left out. */
async function branchFaces(ids: HostelId[]): Promise<Map<string, { coverUrl: string | null; name: string }>> {
  if (ids.length === 0) return new Map();

  const rows = await HostelModel.find({ _id: { $in: ids }, isDeleted: { $ne: true } })
    .select("branchLabel name parentHostelId photos")
    .lean<
      Array<{
        _id: Types.ObjectId;
        branchLabel?: string;
        name: string;
        parentHostelId?: Types.ObjectId | null;
        photos?: HostelPhoto[];
      }>
    >();

  return new Map(
    rows.map((row) => [
      String(row._id),
      {
        coverUrl: resolveHostelPhotos(row.photos, "EXTERIOR")[0]?.url ?? null,
        name: row.parentHostelId ? row.branchLabel || row.name : `${row.name} (main)`,
      },
    ]),
  );
}

export const isShareable = (entry: GatewayConfig | null) =>
  isGatewayPayable(entry) && entry?.mode === "LIVE" && !entry.sharedFrom;

export async function describeSharing(
  hostelId: HostelId,
  entry: GatewayConfig | null,
  principal: ApiPrincipal,
): Promise<GatewaySharingView> {
  const here = String(hostelId);
  const reach = shareReach(principal);
  const rows = await profiles({
    $or: [sharedWith(hostelId), { hostelId: { $in: reach.map((id) => new Types.ObjectId(id)) } }],
  });
  const faces = await branchFaces([
    ...rows.map((row) => row.hostelId),
    ...(entry?.sharedFrom ? [entry.sharedFrom] : []),
  ]);
  const usedBy = (source: string) =>
    rows
      .filter((row) => String(findGateway(row, FONEPAY)?.sharedFrom ?? "") === source)
      .flatMap((row) => faces.get(String(row.hostelId))?.name ?? []);

  return {
    from: entry?.sharedFrom
      ? {
          coverUrl: faces.get(String(entry.sharedFrom))?.coverUrl ?? null,
          id: String(entry.sharedFrom),
          name: faces.get(String(entry.sharedFrom))?.name ?? "Another branch",
        }
      : null,
    sources: rows.flatMap((row) => {
      const id = String(row.hostelId);
      const own = findGateway(row, FONEPAY);
      const face = faces.get(id);

      return id !== here && reach.includes(id) && face && isShareable(own)
        ? [{ coverUrl: face.coverUrl, id, merchantCode: own?.merchantCode ?? null, name: face.name, usedBy: usedBy(id) }]
        : [];
    }),
    usedBy: usedBy(here),
  };
}

const gatewaysOf = (hostelId: HostelId) =>
  HostelPaymentProfileModel.findOne({ hostelId })
    .select("gateways")
    .lean<{ gateways?: GatewayConfig[] } | null>();

/**
 * Makes a branch's Fonepay the same as the source's: terminal, key, login and
 * on/off. All of it lands or none (the model calls ride the transaction), so a
 * branch never signs with one key and logs in with another.
 */
export async function copyGateway(source: HostelId, branch: HostelId, principal: ApiPrincipal): Promise<void> {
  let changed = false;

  await inTransaction(async () => {
    const from = findGateway(await gatewaysOf(source), FONEPAY);

    if (!from || from.sharedFrom) {
      throw new FinanceServiceError("That branch no longer has its own Fonepay.", "GATEWAY_NOT_CONFIGURED");
    }

    const old = findGateway(await gatewaysOf(branch), FONEPAY);
    changed =
      String(old?.sharedFrom ?? "") !== String(source) || (old?.merchantCode ?? null) !== (from.merchantCode ?? null);

    for (const purpose of COPIED) {
      const plaintext = await readSecret(source, FONEPAY, purpose);

      // An unreadable old copy is replaced like a different one.
      if (!plaintext || plaintext === (await readSecret(branch, FONEPAY, purpose).catch(() => null))) continue;

      await putSecret({ hostelId: branch, plaintext, principal, provider: FONEPAY, purpose });
      changed = true;
    }

    await writeEntry(
      branch,
      FONEPAY,
      {
        accountKind: from.accountKind,
        // A QR older than enabledAt is never handed out again, so a new setup starts a new one.
        enabledAt: from.enabledAt ? (!changed && old?.enabledAt) || new Date() : null,
        merchantCode: from.merchantCode,
        mode: from.mode,
        provider: FONEPAY,
        publicKey: from.publicKey,
        sharedFrom: new Types.ObjectId(String(source)),
      },
      principal,
    );
  });

  await auditFinanceAction(principal, {
    action: "GATEWAY_CONFIG_UPDATED",
    amountAfter: 0,
    amountBefore: 0,
    entityId: new Types.ObjectId(String(branch)),
    entityType: "HostelPaymentProfile",
    hostelId: branch,
    reason: `FONEPAY copied from hostel ${String(source)}`,
    source: "GATEWAY_CONFIG_EDITOR",
  });

  if (changed) {
    await notifyGatewayChanged({ actorUserId: principal.userId, hostelId: branch, provider: FONEPAY });
  }
}

/** Carries a change to every branch using it. All are tried; saving again retries a failure. */
export async function syncSharingBranches(source: HostelId, principal: ApiPrincipal): Promise<void> {
  let failed = false;

  for (const branch of await sharingBranches(source)) {
    try {
      await copyGateway(source, branch, principal);
    } catch (error) {
      failed = true;
      console.error(
        JSON.stringify({
          action: "gateway_share_sync_failed",
          hostelId: String(source),
          level: "error",
          message: error instanceof Error ? error.message : "Unknown error",
        }),
      );
    }
  }

  if (failed) {
    throw new FinanceServiceError(
      "Saved here, but not in every branch that uses this Fonepay. Save again.",
      "GATEWAY_SHARE_FAILED",
    );
  }
}

/**
 * Upserts one entry in the array without rewriting the others.
 *
 * Two statements rather than one because MongoDB's positional operator cannot
 * both match a missing element and create it. The `$set` runs first and matches
 * nothing when the entry is new; the `$push` is then guarded by a filter that
 * matches only when it is still absent, so a concurrent save cannot produce two
 * entries for one provider.
 */
export async function writeEntry(
  hostelId: Types.ObjectId | string,
  provider: GatewayProviderName,
  entry: GatewayConfig,
  principal: ApiPrincipal,
): Promise<void> {
  const fields = {
    "gateways.$.accountKind": entry.accountKind,
    "gateways.$.enabledAt": entry.enabledAt ?? null,
    "gateways.$.merchantCode": entry.merchantCode ?? null,
    "gateways.$.mode": entry.mode,
    "gateways.$.publicKey": entry.publicKey ?? null,
    "gateways.$.sharedFrom": entry.sharedFrom ?? null,
    "gateways.$.updatedBy": principal.userId,
  };

  /*
   * Matched on the slot itself (FIN-10). The arrayFilters form threw on a profile
   * with no `gateways` array, and an unchanged save (modifiedCount 0) fell through
   * to the push and its upsert, which collided with the profile's unique hostelId.
   */
  const updated = await HostelPaymentProfileModel.updateOne(
    { hostelId, "gateways.provider": provider },
    { $set: fields },
  );

  if (updated.matchedCount > 0) {
    return;
  }

  await HostelPaymentProfileModel.updateOne(
    { hostelId, "gateways.provider": { $ne: provider } },
    {
      $push: { gateways: { ...entry, updatedBy: principal.userId } },
      $setOnInsert: { createdBy: principal.userId, hostelId },
    },
    { upsert: true },
  );
}
