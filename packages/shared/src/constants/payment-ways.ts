/**
 * The two ways a hostel takes rent, worded once for web and app.
 *
 * Once online payment is on, residents pay only there; cash is still recorded by
 * staff. Manual setup is for the time before that.
 */
export const PAYMENT_WAYS = {
  manual: {
    action: "Set up manual payment",
    name: "Manual payment setup",
    text: "For now: residents pay your QR or bank and send a screenshot.",
  },
  online: {
    action: "Set up online checkout",
    name: "Online payment setup",
    text: "Residents pay you directly from the portal and app.",
  },
} as const;

export const PAYMENT_WAYS_TITLE = "How will residents pay you?";

/**
 * With Fonepay on, a hostel is paid online or in cash and no other way: its QR
 * takes every bank app and wallet. Both servers refuse the rest with these words
 * (Go: `finance/payonline.go`).
 */
export const PAY_ONLINE_ONLY = "Your hostel takes online payment. Pay with Pay now, or give cash to the hostel.";
export const DESK_CASH_ONLY =
  "This hostel takes online payment. Record cash here; anything else is paid online by the resident.";

/** The same rule for a desk screen, from the payment profile's `enabledProviders`. */
export const takesOnlineOnly = (enabledProviders: readonly string[] | null | undefined) =>
  Boolean(enabledProviders?.includes("FONEPAY"));
