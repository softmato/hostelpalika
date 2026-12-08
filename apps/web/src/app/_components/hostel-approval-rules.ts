import type { Hostel } from "./core-portal-shared";

/**
 * Where a hostel stands in review — one reading shared by Hostel Approvals (the
 * list and its side panel) and the full review page, so their buttons can never
 * disagree again. The server enforces the same rule in `approveHostel`
 * (`KYC_NOT_SUBMITTED`, then `AGREEMENT_NOT_SIGNED`); this only shows it first.
 */
type Reviewable = Pick<Hostel, "applicationStatus" | "kyc" | "status">;

export type ApprovalAction = "approve" | "reject" | "request-documents";

const UNDECIDED = new Set(["DRAFT", "PENDING_APPROVAL"]);

export const isApproved = (hostel: Pick<Hostel, "status">) =>
  hostel.status === "APPROVED" || hostel.status === "PUBLISHED";

/**
 * Still with the owner, so not in our queue: a quick sign-up whose KYC was never
 * sent or was sent back, or an older draft that was never submitted or was asked
 * for more documents. Dummy branches and abandoned sign-ups land here.
 */
export function isWithOwner(hostel: Reviewable) {
  if (!UNDECIDED.has(hostel.status)) return false;
  if (hostel.kyc) return hostel.kyc.status !== "SUBMITTED";
  return (
    hostel.applicationStatus === "NEEDS_MORE_INFO" ||
    (hostel.status === "DRAFT" && hostel.applicationStatus !== "PENDING")
  );
}

/** Submitted and waiting on our decision. */
export const isAwaitingDecision = (hostel: Reviewable) =>
  UNDECIDED.has(hostel.status) && !isWithOwner(hostel);

/**
 * Only the decisions valid for the hostel's status — "approve" on one already
 * approved is a no-op button, not a choice. A published hostel has no approval
 * decision left; pulling it is Unpublish, on Listings.
 */
export function actionsForHostel(hostel: Pick<Hostel, "status">): ApprovalAction[] {
  switch (hostel.status) {
    case "DRAFT":
    case "PENDING_APPROVAL":
      return ["approve", "request-documents", "reject"];
    case "APPROVED":
      return ["reject"];
    case "REJECTED":
      return ["approve", "request-documents"];
    default:
      return [];
  }
}

/**
 * Why Approve is locked, or null when it is open. `agreementSigned` is undefined
 * while unknown (still loading, or a moderator who cannot read it): the server's
 * refusal is the gate then.
 */
export function approveBlock(
  hostel: Pick<Hostel, "kyc">,
  agreementSigned: boolean | undefined,
): { detail: string; title: string } | null {
  const kyc = hostel.kyc;
  if (!kyc || kyc.status === "APPROVED") return null;
  if (kyc.status !== "SUBMITTED") {
    return {
      detail:
        kyc.status === "REJECTED"
          ? "Their KYC was sent back. Approve opens once they fix it and submit again."
          : "The owner has not sent their KYC yet. Approve opens once they submit it.",
      title: "Approve is locked: KYC not submitted",
    };
  }
  if (agreementSigned === false) {
    return {
      detail:
        "The owner has not signed the service agreement, the last step of their KYC. Ask them to open Hostel KYC → Agreement in their portal and sign.",
      title: "Approve is locked: agreement not signed",
    };
  }
  return null;
}

/** The KYC column: a quick sign-up's own KYC state, else the older verification flag. */
export function kycLabel(hostel: Pick<Hostel, "kyc" | "verificationStatus">) {
  if (!hostel.kyc) return hostel.verificationStatus.replaceAll("_", " ");
  switch (hostel.kyc.status) {
    case "SUBMITTED":
      return "SUBMITTED";
    case "REJECTED":
      return "SENT BACK";
    case "APPROVED":
      return "VERIFIED";
    default:
      return "NOT SENT";
  }
}
