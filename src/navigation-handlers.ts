import type { WebContents } from "electron";
import type {
  NavigationDiagnosticKind,
  NavigationDiagnosticOutcome,
} from "./diagnostics.js";
import { classifyUrl } from "./url-policy.js";

const USER_GESTURE_WINDOW_MS = 750;
const EXTERNAL_POPUP_DISPOSITIONS = new Set([
  "background-tab",
  "foreground-tab",
  "new-window",
]);

type NavigationDependencies = {
  openExternal: (url: string) => void;
  recordNavigation: (kind: NavigationDiagnosticKind, outcome: NavigationDiagnosticOutcome) => void;
  recover: () => void;
  routeInternal: (url: string) => void;
  now?: () => number;
};

function diagnosticKind(action: ReturnType<typeof classifyUrl>["action"]): NavigationDiagnosticKind {
  switch (action) {
    case "missive-internal":
    case "ordinary-external":
    case "attachment-external":
      return action === "missive-internal" ? "internal" : action;
    default:
      return "denied";
  }
}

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
    dependencies.recordNavigation(diagnosticKind(classifyUrl(event.url).action), "blocked");
  });

  webContents.on("will-navigate", (event) => {
    const decision = classifyUrl(event.url);
    if (decision.action === "missive-internal") return;

    event.preventDefault();
    dependencies.recordNavigation(diagnosticKind(decision.action), "blocked");
  });

  webContents.on("will-redirect", (event) => {
    const decision = classifyUrl(event.url);
    if (decision.action === "missive-internal") return;
    event.preventDefault();
    dependencies.recordNavigation(diagnosticKind(decision.action), "blocked");
  });

  webContents.on("did-navigate", (_event, url) => {
    const decision = classifyUrl(url);
    if (decision.action === "missive-internal") return;
    dependencies.recordNavigation(diagnosticKind(decision.action), "failed");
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
      dependencies.openExternal(decision.url);
    } else {
      dependencies.recordNavigation(diagnosticKind(decision.action), "blocked");
    }
    return { action: "deny" };
  });
}
