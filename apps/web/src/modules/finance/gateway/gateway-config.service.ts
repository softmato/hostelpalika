import { Types } from "mongoose";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { confirmWithLockPin } from "@/modules/auth/lock-pin.service";
import { auditFinanceAction } from "@/modules/finance/audit-finance";
import { FinanceServiceError } from "@/modules/finance/finance.errors";
import { notifyGatewayChanged } from "@/modules/finance/finance-notify";
import {
  fonepayKeyStrings,
  generateFonepayKey,
  parseFonepayKey,
  testFonepayLogin,
} from "@/modules/finance/gateway/fonepay.provider";
import {
  assertReachesSharingBranches,
  copyGateway,
  describeSharing,
  type GatewaySharingView,
  isShareable,
  shareReach,
  sharingBranches,
  syncSharingBranches,
  writeEntry,
} from "@/modules/finance/gateway/gateway-share.service";
import type { GatewayCredentials } from "@/modules/finance/gateway/provider.types";
import {
  describeSecret,
  isGatewayPayable,
  isProduction,
  putSecret,
  readSecret,
  type SecretPurpose,
} from "@/modules/finance/gateway/secret-store";
import { EncryptedSecretModel } from "@hostel/db/models/EncryptedSecret";
import {
  findGateway,
  FONEPAY_PERSONAL_DAILY_LIMIT,
  type GatewayAccountKind,
  type GatewayConfig,
  type GatewayHealthStatus,
  type GatewayMode,
  type GatewayProviderName,
  HostelPaymentProfileModel,
  isGatewayEligible,
} from "@hostel/db/models/HostelPaymentProfile";

import { GATEWAY_PROVIDERS, type GatewayConfigSaveInput } from "./gateway-config.validation";

/**
 * The owner's gateway setup screen (target §11.8, plan item 6.1).
 *
 * Every provider is returned whether or not it is configured, so the screen is a
 * list of what this hostel *could* accept rather than a list of what somebody
 * already set up. An owner who has never opened it sees three cards and what
 * each one needs.
 *
 * **Nothing here returns a secret.** `secret` on the way in is written straight
 * to `EncryptedSecret`; on the way out there is a fingerprint and a date. A key
 * that has been stored can be replaced, never displayed — see `secret-store.ts`.
 */

export type GatewaySecretView = {
  configured: boolean;
  fingerprint: string | null;
  rotatedAt: string | null;
};

export type GatewayConfigView = {
  accountKind: GatewayAccountKind;
  /** Whether the owner has switched it on. */
  enabled: boolean;
  enabledAt: string | null;
  /**
   * What the last health check concluded, and the sentence behind it.
   *
   * Read from the stored verdict rather than recomputed here: this endpoint is
   * opened whenever an owner edits a merchant code, and recounting a week of
   * attempts on every one of those would make an infrequent job's work into a
   * per-request cost. The daily run is what keeps it current.
   */
  health: { detail: string | null; status: GatewayHealthStatus } | null;
  lastEventAt: string | null;
  lastVerifiedAt: string | null;
  merchantCode: string | null;
  mode: GatewayMode;
  /** Fonepay's API password: set or not, never the value. Null for other providers. */
  password: GatewaySecretView | null;
  /** Why this entry cannot be enabled, in words for the owner. Null when it can. */
  blockedReason: string | null;
  /** Whether residents are actually being offered it right now. */
  payable: boolean;
  provider: GatewayProviderName;
  /** Fonepay's public key (base64 SPKI), for the owner to send their bank. */
  publicKey: string | null;
  /** Fonepay's API username: set or not, never the value. Null for other providers. */
  username: GatewaySecretView | null;
  secret: GatewaySecretView;
  /** Fonepay only: one setup used by several of an owner's branches. */
  sharing: GatewaySharingView | null;
  webhookSecret: GatewaySecretView;
};

/** What each provider needs before it can be switched on, for the setup screen. */
export const GATEWAY_REQUIREMENTS: Record<
  GatewayProviderName,
  { merchantCodeLabel: string | null; secretLabel: string }
> = {
  ESEWA: {
    merchantCodeLabel: "Product code (eSewa calls it the merchant/service code)",
    secretLabel: "Secret key",
  },
  FONEPAY: {
    merchantCodeLabel: "Terminal ID (from your bank's Fonepay team)",
    secretLabel: "Private key",
  },
  KHALTI: {
    merchantCodeLabel: null,
    secretLabel: "Live secret key (from the Khalti merchant dashboard)",
  },
};

const PERSONAL_ACCOUNT_MESSAGE =
  `A personal wallet can only receive about NPR ` +
  `${FONEPAY_PERSONAL_DAILY_LIMIT.toLocaleString("en-IN")} per day, so rent payments ` +
  `would start failing partway through the month. Use a registered merchant ` +
  `account for online payments, or collect this one through your bank account instead.`;

/**
 * Why this entry cannot go live, phrased for the person who has to fix it.
 *
 * Returned as prose rather than a code because it is the only text on the screen
 * that tells an owner what to ask their bank for, and every one of these has a
 * different answer.
 */
function blockedReasonFor(entry: GatewayConfig | null): string | null {
  if (!entry) {
    return null;
  }

  if (entry.accountKind === "PERSONAL") {
    return PERSONAL_ACCOUNT_MESSAGE;
  }

  if (!isGatewayEligible(entry)) {
    return `Add the ${GATEWAY_REQUIREMENTS[entry.provider].merchantCodeLabel ?? "merchant code"} first.`;
  }

  if (entry.mode === "SANDBOX" && isProduction()) {
    return "This is still in test mode, so it is not shown to residents. Switch it to live once your merchant account is approved.";
  }

  return null;
}

function toSecretView(described: {
  configured: boolean;
  fingerprint: string | null;
  rotatedAt: Date | null;
}): GatewaySecretView {
  return {
    configured: described.configured,
    fingerprint: described.fingerprint,
    rotatedAt: described.rotatedAt ? described.rotatedAt.toISOString() : null,
  };
}

export async function listGatewayConfigs(
  hostelId: Types.ObjectId | string,
  /** Whose other branches to offer; left out, no row says anything about sharing. */
  principal?: ApiPrincipal,
): Promise<GatewayConfigView[]> {
  await connectToDatabase();

  const profile = await HostelPaymentProfileModel.findOne({ hostelId })
    .select("gateways")
    .lean<{ gateways?: GatewayConfig[] } | null>();

  return Promise.all(
    GATEWAY_PROVIDERS.map(async (provider) => {
      const entry = findGateway(profile, provider);
      const fonepay = provider === "FONEPAY";
      const [secret, webhookSecret, username, password, sharing] = await Promise.all([
        describeSecret(hostelId, provider, "GATEWAY_SECRET"),
        describeSecret(hostelId, provider, "GATEWAY_WEBHOOK_SECRET"),
        fonepay ? describeSecret(hostelId, provider, "GATEWAY_USERNAME") : null,
        fonepay ? describeSecret(hostelId, provider, "GATEWAY_PASSWORD") : null,
        fonepay && principal ? describeSharing(hostelId, entry, principal) : null,
      ]);

      return {
        accountKind: entry?.accountKind ?? "MERCHANT",
        blockedReason: blockedReasonFor(entry),
        enabled: Boolean(entry?.enabledAt),
        enabledAt: entry?.enabledAt ? new Date(entry.enabledAt).toISOString() : null,
        // Null until the daily job has run at least once against this entry —
        // "unknown" is honest, and better than a green tick nobody earned.
        health:
          entry?.healthStatus && entry.healthStatus !== "UNKNOWN"
            ? {
                detail: entry.healthDetail ?? null,
                status: entry.healthStatus as GatewayHealthStatus,
              }
            : null,
        lastEventAt: entry?.lastEventAt
          ? new Date(entry.lastEventAt).toISOString()
          : null,
        lastVerifiedAt: entry?.lastVerifiedAt
          ? new Date(entry.lastVerifiedAt).toISOString()
          : null,
        merchantCode: entry?.merchantCode ?? null,
        mode: entry?.mode ?? "SANDBOX",
        password: password ? toSecretView(password) : null,
        payable: isGatewayPayable(entry),
        provider,
        publicKey: entry?.publicKey ?? null,
        secret: toSecretView(secret),
        sharing,
        username: username ? toSecretView(username) : null,
        webhookSecret: toSecretView(webhookSecret),
      };
    }),
  );
}

/**
 * Creates or updates one provider's entry, and stores its secret if one was sent.
 *
 * The two writes are ordered **secret first**. A crash between them leaves a
 * stored key with no enabled entry, which is inert; the other order would leave
 * an entry marked live with no key behind it, and the resident-facing failure
 * for that is a checkout that dies after the resident has committed to paying.
 */
export async function saveGatewayConfig(
  hostelId: Types.ObjectId | string,
  input: GatewayConfigSaveInput,
  principal: ApiPrincipal,
): Promise<GatewayConfigView[]> {
  await connectToDatabase();

  const profile = await HostelPaymentProfileModel.findOne({ hostelId })
    .select("gateways")
    .lean<{ gateways?: GatewayConfig[] } | null>();

  const existing = findGateway(profile, input.provider);

  if (input.useFrom) {
    await adoptSharedGateway(hostelId, input.useFrom, input.pin, principal);

    return listGatewayConfigs(hostelId, principal);
  }

  if (existing?.sharedFrom) {
    throw new FinanceServiceError(
      "This branch uses another branch's Fonepay. Change it there, or stop sharing first.",
      "GATEWAY_SHARED",
    );
  }

  if (input.provider === "FONEPAY") await assertReachesSharingBranches(hostelId, principal);

  let secret = input.secret;
  let publicKey = existing?.publicKey ?? null;

  // A Fonepay key is read before anything is stored: one that cannot sign would
  // fail only when a resident pays. Stored as Fonepay's own shape (base64 PKCS#8)
  // whatever it was pasted as, with its public half kept for the bank.
  if (input.provider === "FONEPAY" && (input.secret || input.generateKey)) {
    let pair: { privateKey: string; publicKey: string };

    if (input.generateKey) {
      pair = generateFonepayKey();
    } else {
      try {
        pair = fonepayKeyStrings(parseFonepayKey(input.secret ?? ""));
      } catch (error) {
        throw new FinanceServiceError(
          `That private key could not be used: ${error instanceof Error ? error.message : "unreadable"}.`,
          "GATEWAY_KEY_INVALID",
        );
      }
    }

    secret = pair.privateKey;
    publicKey = pair.publicKey;
  }

  // The bank's own secret key has no public half, and that is how every screen
  // tells the two products apart.
  if (input.secretKey) {
    secret = input.secretKey;
    publicKey = null;
  }

  // Moving between Fonepay's two products leaves the old login and merchant number
  // behind: they do not open the new one, and kept they would read as "ready".
  const switched =
    input.provider === "FONEPAY" &&
    Boolean(secret) &&
    existing !== null &&
    Boolean(existing.publicKey) !== Boolean(publicKey) &&
    (await describeSecret(hostelId, "FONEPAY", "GATEWAY_SECRET")).configured;

  // Who receives the rent is the one thing on this screen a stolen session would
  // change, so every change to it carries the PIN, as a balance adjustment does,
  // and the PIN is checked before anything is written.
  const merchantChanged =
    Boolean(input.merchantCode) && input.merchantCode !== (existing?.merchantCode ?? null);
  const credentialsChanged = Boolean(
    secret || input.webhookSecret || input.username || input.password,
  );

  if (credentialsChanged || merchantChanged) {
    await confirmPayoutPin(principal, input.pin);
  }

  const writes: [SecretPurpose, string | undefined][] = [
    ["GATEWAY_SECRET", secret],
    ["GATEWAY_WEBHOOK_SECRET", input.webhookSecret],
    ["GATEWAY_USERNAME", input.username],
    ["GATEWAY_PASSWORD", input.password],
  ];

  for (const [purpose, plaintext] of writes) {
    if (plaintext) {
      await putSecret({ hostelId, plaintext, principal, provider: input.provider, purpose });
    }
  }

  if (switched) {
    const stale = [
      ...(input.username ? [] : ["GATEWAY_USERNAME"]),
      ...(input.password ? [] : ["GATEWAY_PASSWORD"]),
    ];

    await EncryptedSecretModel.deleteMany({ hostelId, provider: input.provider, purpose: { $in: stale } });
  }

  const merchantCode =
    input.merchantCode === undefined
      ? ((switched ? null : existing?.merchantCode) ?? null)
      : input.merchantCode || null;

  const next: GatewayConfig = {
    accountKind: input.accountKind,
    enabledAt: existing?.enabledAt ?? null,
    merchantCode,
    mode: input.mode,
    provider: input.provider,
    publicKey: input.provider === "FONEPAY" ? publicKey : null,
  };

  if (input.enabled !== undefined) {
    next.enabledAt = input.enabled ? (existing?.enabledAt ?? new Date()) : null;
  }

  if (next.enabledAt) {
    await assertEnablable(hostelId, next);
  }

  await writeEntry(hostelId, input.provider, next, principal);

  await auditFinanceAction(principal, {
    action: "GATEWAY_CONFIG_UPDATED",
    // No money moves; the audit envelope requires both amounts, and zero is honest.
    amountAfter: 0,
    amountBefore: 0,
    entityId: new Types.ObjectId(String(hostelId)),
    entityType: "HostelPaymentProfile",
    hostelId,
    reason:
      `${input.provider} ${input.accountKind} ${input.mode}` +
      `${next.enabledAt ? " enabled" : " disabled"}` +
      `${secret ? " (secret written)" : ""}` +
      `${input.generateKey ? " (key generated)" : ""}`,
    source: "GATEWAY_CONFIG_EDITOR",
  });

  if (credentialsChanged || merchantChanged) {
    await notifyGatewayChanged({
      actorUserId: principal.userId,
      hostelId,
      provider: input.provider,
    });
  }

  if (input.provider === "FONEPAY") {
    await syncSharingBranches(hostelId, principal);
  }

  return listGatewayConfigs(hostelId, principal);
}

/** Guards every change to where online payments go. */
async function confirmPayoutPin(principal: ApiPrincipal, pin: string | undefined): Promise<void> {
  if (principal.temporaryCredentialId) {
    throw new FinanceServiceError(
      "Temporary access cannot change where payments go.",
      "TEMPORARY_ACCESS_FORBIDDEN",
    );
  }

  if (!pin) {
    throw new FinanceServiceError(
      "Enter your PIN to change where payments go.",
      "LOCK_PIN_REQUIRED",
    );
  }

  await confirmWithLockPin(principal.userId, pin);
}

/**
 * Points a branch at another of the owner's branches. The login is tried first,
 * so a branch never starts on a setup Fonepay refuses.
 */
async function adoptSharedGateway(
  hostelId: Types.ObjectId | string,
  source: string,
  pin: string | undefined,
  principal: ApiPrincipal,
): Promise<void> {
  const allowed = source !== String(hostelId) && shareReach(principal).includes(source);
  const profile = allowed
    ? await HostelPaymentProfileModel.findOne({ hostelId: source })
        .select("gateways")
        .lean<{ gateways?: GatewayConfig[] } | null>()
    : null;

  if (!isShareable(findGateway(profile, "FONEPAY"))) {
    throw new FinanceServiceError(
      "That branch does not have its own Fonepay taking payments.",
      "GATEWAY_NOT_CONFIGURED",
    );
  }

  if ((await sharingBranches(hostelId)).length > 0) {
    throw new FinanceServiceError(
      "Other branches use this branch's Fonepay. Stop sharing it there first.",
      "GATEWAY_SHARED",
    );
  }

  await confirmPayoutPin(principal, pin);
  await testGatewayConnection(source, "FONEPAY");
  await copyGateway(source, hostelId, principal);
}

/** The sealed values each provider needs before it may go live. */
function credentialPurposes(provider: GatewayProviderName): SecretPurpose[] {
  return provider === "FONEPAY"
    ? ["GATEWAY_SECRET", "GATEWAY_USERNAME", "GATEWAY_PASSWORD"]
    : ["GATEWAY_SECRET"];
}

const CREDENTIAL_LABELS: Partial<Record<SecretPurpose, string>> = {
  GATEWAY_PASSWORD: "Fonepay password",
  GATEWAY_USERNAME: "Fonepay username",
};

/**
 * "Check connection": does the stored Fonepay login, with this hostel's key, get
 * past Fonepay? Pays nothing. Run once the bank has approved the hostel, before
 * switching Fonepay on — it works before the gateway is enabled, which checkout
 * does not.
 */
export async function testGatewayConnection(
  hostelId: Types.ObjectId | string,
  provider: GatewayProviderName,
): Promise<{ ok: true; provider: GatewayProviderName; sandbox: boolean; testedAt: string }> {
  if (provider !== "FONEPAY") {
    throw new FinanceServiceError(
      "A connection check is available for Fonepay only.",
      "GATEWAY_NOT_CONFIGURED",
    );
  }

  await connectToDatabase();

  const profile = await HostelPaymentProfileModel.findOne({ hostelId })
    .select("gateways")
    .lean<{ gateways?: GatewayConfig[] } | null>();
  const entry = findGateway(profile, provider);

  if (!entry?.merchantCode) {
    throw new FinanceServiceError("Save the terminal ID first.", "GATEWAY_NOT_CONFIGURED");
  }

  let credentials: GatewayCredentials;

  if (entry.mode !== "LIVE") {
    const { FONEPAY_SANDBOX_PASSWORD, FONEPAY_SANDBOX_PRIVATE_KEY, FONEPAY_SANDBOX_TERMINAL_ID, FONEPAY_SANDBOX_USERNAME } =
      process.env;

    if (!FONEPAY_SANDBOX_TERMINAL_ID || !FONEPAY_SANDBOX_PRIVATE_KEY || !FONEPAY_SANDBOX_USERNAME || !FONEPAY_SANDBOX_PASSWORD) {
      throw new FinanceServiceError(
        "Fonepay's test merchant is not set up on this server. Switch to live to check your own login.",
        "GATEWAY_NOT_CONFIGURED",
      );
    }

    credentials = {
      merchantCode: FONEPAY_SANDBOX_TERMINAL_ID,
      password: FONEPAY_SANDBOX_PASSWORD,
      provider,
      sandbox: true,
      secret: FONEPAY_SANDBOX_PRIVATE_KEY,
      username: FONEPAY_SANDBOX_USERNAME,
      webhookSecret: FONEPAY_SANDBOX_PRIVATE_KEY,
    };
  } else {
    const values: Partial<Record<SecretPurpose, string>> = {};

    for (const purpose of credentialPurposes(provider)) {
      const plain = await readSecret(hostelId, provider, purpose);

      if (!plain) {
        throw new FinanceServiceError(
          `Save the ${CREDENTIAL_LABELS[purpose] ?? "private key"} first.`,
          "GATEWAY_NOT_CONFIGURED",
        );
      }

      values[purpose] = plain;
    }

    credentials = {
      merchantCode: entry.merchantCode,
      password: values.GATEWAY_PASSWORD,
      provider,
      sandbox: false,
      secret: values.GATEWAY_SECRET ?? "",
      username: values.GATEWAY_USERNAME,
      webhookSecret: values.GATEWAY_SECRET ?? "",
    };
  }

  await testFonepayLogin(credentials);

  return { ok: true, provider, sandbox: credentials.sandbox, testedAt: new Date().toISOString() };
}

/**
 * Everything that must be true before residents are sent to a provider.
 *
 * Checked here rather than only in the form, because the form is one caller and
 * this is the invariant. Enabling a gateway is the single action on this screen
 * that can misdirect somebody's money.
 */
async function assertEnablable(
  hostelId: Types.ObjectId | string,
  entry: GatewayConfig,
): Promise<void> {
  if (entry.accountKind === "PERSONAL") {
    throw new FinanceServiceError(PERSONAL_ACCOUNT_MESSAGE, "GATEWAY_NOT_ELIGIBLE");
  }

  if (!isGatewayEligible(entry)) {
    throw new FinanceServiceError(
      `${entry.provider} needs a merchant code before it can take payments.`,
      "GATEWAY_NOT_CONFIGURED",
    );
  }

  if (entry.mode !== "LIVE") {
    return;
  }

  for (const purpose of credentialPurposes(entry.provider)) {
    const described = await describeSecret(hostelId, entry.provider, purpose);

    if (!described.configured) {
      const label =
        CREDENTIAL_LABELS[purpose] ?? GATEWAY_REQUIREMENTS[entry.provider].secretLabel.toLowerCase();

      throw new FinanceServiceError(`Enter the ${label} before going live.`, "GATEWAY_NOT_CONFIGURED");
    }
  }
}

/**
 * Removes a provider entirely, including its stored keys.
 *
 * The keys go with it. Leaving them behind means a hostel that removed a
 * provider still holds a signing secret for it, which is a credential nobody is
 * watching and nobody meant to keep.
 */
export async function deleteGatewayConfig(
  hostelId: Types.ObjectId | string,
  provider: GatewayProviderName,
  principal: ApiPrincipal,
): Promise<GatewayConfigView[]> {
  await connectToDatabase();

  if (provider === "FONEPAY") await assertReachesSharingBranches(hostelId, principal);

  // Branches using this Fonepay lose it too: their copies are the same key, and
  // nobody would be left to keep them right.
  for (const branch of provider === "FONEPAY" ? await sharingBranches(hostelId) : []) {
    await removeEntry(branch, provider, principal);
    await notifyGatewayChanged({ actorUserId: principal.userId, hostelId: branch, provider });
  }

  await removeEntry(hostelId, provider, principal);

  return listGatewayConfigs(hostelId, principal);
}

async function removeEntry(
  hostelId: Types.ObjectId | string,
  provider: GatewayProviderName,
  principal: ApiPrincipal,
): Promise<void> {
  await HostelPaymentProfileModel.updateOne(
    { hostelId },
    { $pull: { gateways: { provider } } },
  );

  await EncryptedSecretModel.deleteMany({ hostelId, provider });

  await auditFinanceAction(principal, {
    action: "GATEWAY_CONFIG_REMOVED",
    amountAfter: 0,
    amountBefore: 0,
    entityId: new Types.ObjectId(String(hostelId)),
    entityType: "HostelPaymentProfile",
    hostelId,
    reason: `${provider} removed, stored keys deleted`,
    source: "GATEWAY_CONFIG_EDITOR",
  });
}
