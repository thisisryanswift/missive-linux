import type { Session, WebContents } from "electron";
import { isMissiveOrigin } from "./url-policy.js";

const ALLOWED_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "notifications",
]);

export function shouldAllowPermission(permission: string, requestingOrigin: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission) && isMissiveOrigin(requestingOrigin);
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
