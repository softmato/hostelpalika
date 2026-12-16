/** The kitchen's stock switches (Cook tab). Each is off until the owner turns it on. */
export const COOK_STOCK_ACTIONS = ["USE", "COUNT", "RECEIVE", "BUY"] as const;
export type CookStockAction = (typeof COOK_STOCK_ACTIONS)[number];

/** What the kitchen may do in stock. The old single switch, turned on, is Use. */
export function cookActionsFrom(settings?: { cookCanUseStock?: boolean; cookStockActions?: string[] } | null): string[] {
  if (Array.isArray(settings?.cookStockActions)) return settings.cookStockActions;
  return settings?.cookCanUseStock === true ? ["USE"] : [];
}

/** The switch an entry kind needs; null for kinds the kitchen never enters. */
export function cookActionFor(kind: string): CookStockAction | null {
  if (kind === "USE" || kind === "WASTE") return "USE";
  if (kind === "COUNT" || kind === "BUY") return kind;
  return null;
}
