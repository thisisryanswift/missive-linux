const MISSIVE_ORIGIN = "https://mail.missiveapp.com";
const ALLOWED_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "notifications",
]);

export function isTrustedPermissionOrigin(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.origin === MISSIVE_ORIGIN && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

export function shouldAllowPermission(permission: string, requestingOrigin: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission) && isTrustedPermissionOrigin(requestingOrigin);
}

export function configurePermissionHandlers(session: Session, mainWebContents: WebContents): void {
  session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => (
    webContents === mainWebContents
    && details.isMainFrame
    && shouldAllowPermission(permission, requestingOrigin)
  ));
  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingOrigin = "requestingUrl" in details ? details.requestingUrl : "";
    callback(
      webContents === mainWebContents
      && details.isMainFrame
      && shouldAllowPermission(permission, requestingOrigin),
    );
  });
}
import type { Session, WebContents } from "electron";
