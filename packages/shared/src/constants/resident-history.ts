/**
 * Words for the resident edit history (GET /hostel-admin/residents/:id/history),
 * shared by the web panel and the app so both say the same thing.
 */

export type ResidentHistoryChange = { field: string; from: unknown; to: unknown };

export type ResidentHistoryEntry = {
  actor: { id: string; name: string } | null;
  at: string;
  changes: ResidentHistoryChange[];
  id: string;
  source: "STAFF" | "RESIDENT_CARD";
};

/** Card fields that are files: the value is an asset id, shown as a picture. */
export const HISTORY_FILE_FIELDS = new Set(["photoAssetId", "signatureAssetId", "idDocumentAssetId"]);

const LABELS: Record<string, string> = {
  depositAmount: "Deposit",
  email: "Email",
  firstName: "First name",
  idDocumentAssetId: "ID document",
  lastName: "Last name",
  monthlyFee: "Monthly rent",
  moveInDate: "Check-in date",
  phone: "Phone",
  photoAssetId: "Photo",
  primaryEmail: "Email",
  primaryPhone: "Phone",
  residentType: "Resident type",
  roomType: "Room type",
  signature: "Signature",
  signatureAssetId: "Signature photo",
};

/** `citizenshipNumber` → "Citizenship number". */
export function historyFieldLabel(field: string): string {
  if (LABELS[field]) return LABELS[field];
  const words = field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A stored value as one line of text; lists and objects are flattened, empty is "—". */
export function historyValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map(historyValue).join(", ") || "—";
  if (typeof value === "object") {
    return (
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => `${historyFieldLabel(k)}: ${historyValue(v)}`)
        .join(" · ") || "—"
    );
  }
  return String(value);
}

/** Who made the change, in a sentence. */
export function historyWho(entry: ResidentHistoryEntry): string {
  if (entry.source === "RESIDENT_CARD") return "Resident changed their ID card";
  return entry.actor?.name ? `Edited by ${entry.actor.name}` : "Edited by staff";
}
