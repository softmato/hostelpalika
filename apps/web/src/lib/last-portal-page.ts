/**
 * The portal page this tab was last on, so the guide's "Back to portal" returns
 * there: the same branch, and the same hostel in a superadmin's support tab.
 * Per tab, so two portals open side by side do not send each other home.
 */
const KEY = "last-portal-page";

export function rememberPortalPage(path: string) {
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Storage switched off: the guide falls back to the role's own portal.
  }
}

export function lastPortalPage() {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
