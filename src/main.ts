import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, Menu, nativeImage, shell, Tray } from "electron";
import {
  initializeDiagnostics,
  normalizeChildProcessType,
  normalizeRendererReason,
  type Diagnostics,
  type NavigationDiagnosticKind,
} from "./diagnostics.js";
import {
  sanitizeSuggestedFilename,
  shouldAllowDownload,
} from "./download-policy.js";
import { filterElectronRuntimeArgs } from "./invocation.js";
import { parseLaunchInvocation } from "./launch-policy.js";
import { configureNavigationHandlers } from "./navigation-handlers.js";
import { configurePermissionHandlers } from "./permission-policy.js";
import { classifyUrl } from "./url-policy.js";

const MISSIVE_URL = "https://mail.missiveapp.com/";
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let rendererReady = false;
let showRequested = false;
let stopRecorded = false;
let diagnostics: Diagnostics = { record: () => {} };
let pendingUrl: string | null = null;

app.setName("Missive Desktop for Linux (Unofficial)");
app.setDesktopName("missive-linux.desktop");
app.setPath("userData", path.join(app.getPath("home"), ".config", "missive-linux"));

function userArgs(argv: readonly string[]): string[] {
  // Electron inserts its own switches ahead of the development app path.
  return filterElectronRuntimeArgs(argv).slice(app.isPackaged ? 1 : 2);
}

function diagnosticKind(raw: string): NavigationDiagnosticKind {
  const action = classifyUrl(raw).action;
  if (action === "missive-internal") return "internal";
  if (action === "ordinary-external" || action === "attachment-external") return action;
  return "denied";
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    showRequested = true;
    return;
  }
  showRequested = false;
  diagnostics.record("window", { action: "show" });
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.moveTop();
  mainWindow.focus();
}

function openExternalSafely(url: string): void {
  const kind = diagnosticKind(url);
  void shell.openExternal(url).then(() => {
    diagnostics.record("navigation", { kind, outcome: "opened" });
  }).catch(() => {
    diagnostics.record("navigation", { kind, outcome: "failed" });
    diagnostics.record("main_failure", { source: "external-open" });
  });
}

async function loadMainUrl(url: string): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  try {
    await mainWindow.loadURL(url);
    return true;
  } catch {
    diagnostics.record("navigation", { kind: diagnosticKind(url), outcome: "failed" });
    return false;
  }
}

async function routeUrl(raw: string): Promise<void> {
  const decision = classifyUrl(raw);
  if (decision.action === "missive-internal") {
    if (!rendererReady || !mainWindow) {
      pendingUrl = decision.url;
      return;
    }
    if (await loadMainUrl(decision.url)) {
      diagnostics.record("navigation", { kind: "internal", outcome: "routed" });
      showWindow();
    }
    return;
  }

  diagnostics.record("navigation", { kind: diagnosticKind(raw), outcome: "blocked" });
}

function configureDownloads(window: BrowserWindow): void {
  window.webContents.session.on("will-download", (_event, item, webContents) => {
    const urlChain = item.getURLChain();
    if (!shouldAllowDownload(webContents?.getURL(), urlChain, item.hasUserGesture())) {
      diagnostics.record("download", { outcome: "rejected" });
      item.cancel();
      return;
    }

    diagnostics.record("download", { outcome: "allowed" });
    const filename = sanitizeSuggestedFilename(item.getFilename());
    item.setSaveDialogOptions({
      defaultPath: path.join(app.getPath("downloads"), filename),
    });
    item.once("done", (_doneEvent, state) => {
      diagnostics.record("download", { outcome: state });
    });
  });
}

const initialValidation = parseLaunchInvocation(userArgs(process.argv));
if (!initialValidation.ok) {
  app.exit(2);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  diagnostics = initializeDiagnostics(path.join(app.getPath("userData"), "logs"));
  diagnostics.record("app_start", {
    app_version: app.getVersion(),
    electron_version: process.versions.electron ?? "unknown",
    chromium_version: process.versions.chrome ?? "unknown",
    platform: process.platform === "linux" ? "linux" : "unknown",
    kernel: os.release(),
    architecture: process.arch === "x64" || process.arch === "arm64" ? process.arch : "unknown",
  });
  process.on("uncaughtExceptionMonitor", (_error, origin) => {
    diagnostics.record("main_failure", {
      source: origin === "unhandledRejection" ? "unhandled-rejection" : "uncaught-exception-monitor",
    });
  });
  diagnostics.record("launch", {
    mode: initialValidation.invocation.mode === "hidden" ? "hidden" : "visible",
    packaged: app.isPackaged,
  });

  app.on("second-instance", (_event, argv) => {
    const result = parseLaunchInvocation(userArgs(argv));
    if (!result.ok) {
      diagnostics.record("second_instance", { action: "rejected" });
      showWindow();
      return;
    }
    const { url } = result.invocation;
    diagnostics.record("second_instance", { action: url ? "internal-route" : "show" });
    if (url) void routeUrl(url);
    showWindow();
  });

  app.on("child-process-gone", (_event, details) => {
    diagnostics.record("child_process_gone", {
      type: normalizeChildProcessType(details.type),
      reason: normalizeRendererReason(details.reason),
      exit_code: details.exitCode,
    });
  });

  app.whenReady().then(async () => {
    const iconPath = path.join(__dirname, "..", "assets", "missive-linux.png");
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
      throw new Error(`Could not load application icon from ${iconPath}`);
    }

    mainWindow = new BrowserWindow({
      title: "Missive Desktop for Linux (Unofficial)",
      width: 1400,
      height: 1000,
      icon,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        safeDialogs: true,
        sandbox: true,
        partition: "persist:missive",
      },
    });

    mainWindow.on("close", (event) => {
      if (quitting) return;
      diagnostics.record("window", { action: "close-request" });
      event.preventDefault();
      mainWindow?.hide();
      diagnostics.record("window", { action: "hide" });
    });
    mainWindow.on("unresponsive", () => {
      diagnostics.record("renderer_status", { status: "unresponsive" });
    });
    mainWindow.on("responsive", () => {
      diagnostics.record("renderer_status", { status: "responsive" });
    });

    configureNavigationHandlers(mainWindow.webContents, {
      openExternal: openExternalSafely,
      recordNavigation: (kind, outcome) => diagnostics.record("navigation", { kind, outcome }),
      recover: () => {
        void loadMainUrl(MISSIVE_URL);
      },
      routeInternal: (url) => {
        void routeUrl(url);
      },
    });

    // Not did-finish-load: loadURL rejects hash navigations until loading stops.
    mainWindow.webContents.on("did-stop-loading", () => {
      rendererReady = true;
      const next = pendingUrl;
      pendingUrl = null;
      if (next) void routeUrl(next);
    });
    mainWindow.webContents.on("will-prevent-unload", () => {
      // The page vetoed the quit, so the app keeps running with close-to-tray.
      if (!quitting) return;
      quitting = false;
    });
    mainWindow.webContents.on("did-fail-load", (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      diagnostics.record("load_failure", {
        error_code: errorCode,
        kind: diagnosticKind(validatedURL),
      });
    });
    mainWindow.webContents.on("render-process-gone", (_event, details) => {
      diagnostics.record("renderer_status", {
        status: "gone",
        reason: normalizeRendererReason(details.reason),
        exit_code: details.exitCode,
      });
    });

    configureDownloads(mainWindow);

    configurePermissionHandlers(mainWindow.webContents.session, mainWindow.webContents);

    tray = new Tray(icon.resize({ width: 22, height: 22 }));
    tray.setToolTip("Missive Desktop for Linux (Unofficial)");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Show Missive", click: showWindow },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]));
    tray.on("click", () => {
      diagnostics.record("window", { action: "tray-activate" });
      showWindow();
    });

    // A link from a second launch may already be pending and is newer than ours.
    const { mode, url } = initialValidation.invocation;
    if (url && !pendingUrl) pendingUrl = url;
    await loadMainUrl(MISSIVE_URL);
    if (mode !== "hidden" || showRequested) showWindow();
  }).catch(() => {
    diagnostics.record("main_failure", { source: "startup" });
    stopRecorded = true;
    diagnostics.record("app_stop", { reason: "startup-failure" });
    app.exit(1);
  });

  app.on("window-all-closed", () => {
    if (quitting) app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
  });

  // Not before-quit: the page can still veto the quit at that point.
  app.on("quit", () => {
    if (stopRecorded) return;
    stopRecorded = true;
    diagnostics.record("app_stop", { reason: "quit" });
  });
}
