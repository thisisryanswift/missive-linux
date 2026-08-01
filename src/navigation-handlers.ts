import type { WebContents } from "electron";
import { classifyUrl } from "./url-policy.js";

const USER_GESTURE_WINDOW_MS = 750;
const EXTERNAL_POPUP_DISPOSITIONS = new Set([
  "background-tab",
  "foreground-tab",
  "new-window",
]);

type NavigationDependencies = {
  confirmExternal: (url: string) => void;
  log: (message: string) => void;
  recover: () => void;
  routeInternal: (url: string) => void;
  now?: () => number;
};

export function configureNavigationHandlers(
  webContents: WebContents,
  dependencies: NavigationDependencies,
): void {
  const now = dependencies.now ?? Date.now;
  let lastUserGestureAt = Number.NEGATIVE_INFINITY;
  const hasRecentUserGesture = (): boolean => now() - lastUserGestureAt <= USER_GESTURE_WINDOW_MS;
  const consumeUserGesture = (): boolean => {
    if (!hasRecentUserGesture()) return false;
    lastUserGestureAt = Number.NEGATIVE_INFINITY;
    return true;
  };

  webContents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown" && (input.key === "Enter" || input.key === " ")) {
      lastUserGestureAt = now();
    }
  });
  webContents.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type === "mouseDown") lastUserGestureAt = now();
  });

  webContents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame || classifyUrl(event.url).action === "missive-internal") return;
    event.preventDefault();
    dependencies.log("[navigation] blocked untrusted subframe");
  });

  webContents.on("will-navigate", (event) => {
    const decision = classifyUrl(event.url);
    if (decision.action === "missive-internal") return;

    event.preventDefault();
    dependencies.log(`[navigation] blocked navigation: ${decision.action}`);
  });

  webContents.on("will-redirect", (event) => {
    if (classifyUrl(event.url).action === "missive-internal") return;
    event.preventDefault();
    dependencies.log("[navigation] blocked external redirect");
  });

  webContents.on("did-navigate", (_event, url) => {
    if (classifyUrl(url).action === "missive-internal") return;
    dependencies.log("[navigation] recovering unexpected final origin");
    dependencies.recover();
  });

  webContents.setWindowOpenHandler(({ disposition, url }) => {
    const decision = classifyUrl(url);
    if (decision.action === "missive-internal") {
      dependencies.routeInternal(decision.url);
    } else if (
      EXTERNAL_POPUP_DISPOSITIONS.has(disposition)
      && consumeUserGesture()
      && (decision.action === "attachment-external" || decision.action === "ordinary-external")
    ) {
      dependencies.confirmExternal(decision.url);
    } else {
      dependencies.log(`[window-open] blocked: ${decision.action}`);
    }
    return { action: "deny" };
  });
}
