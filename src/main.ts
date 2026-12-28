import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, clipboard, Menu, nativeImage, shell, Tray, type NativeImage } from "electron";
import { configureContextMenu } from "./context-menu.js";
import {
  initializeDiagnostics,
  normalizeChildProcessType,
  normalizeRendererReason,
  type Diagnostics,
} from "./diagnostics.js";
import {
  sanitizeSuggestedFilename,
  shouldAllowDownload,
} from "./download-policy.js";
import { filterElectronRuntimeArgs } from "./invocation.js";
import { parseLaunchInvocation } from "./launch-policy.js";
import { configureNavigationHandlers, navigationKind } from "./navigation-handlers.js";
import { configurePermissionHandlers } from "./permission-policy.js";
import { MISSIVE_URL } from "./url-policy.js";
import { WindowController } from "./window-controller.js";

app.setName("Missive Desktop for Linux (Unofficial)");
app.setDesktopName("missive-linux.desktop");
app.setPath("userData", path.join(app.getPath("home"), ".config", "missive-linux"));

function userArgs(argv: readonly string[]): string[] {
  // Electron inserts its own switches ahead of the development app path.
  return filterElectronRuntimeArgs(argv).slice(app.isPackaged ? 1 : 2);
}

function openExternalSafely(url: string, diagnostics: Diagnostics): void {
  const kind = navigationKind(url);
  void shell.openExternal(url).then(() => {
    diagnostics.record("navigation", { kind, outcome: "opened" });
  }).catch(() => {
    diagnostics.record("navigation", { kind, outcome: "failed" });
    diagnostics.record("main_failure", { source: "external-open" });
  });
}

function recordRendererHealth(window: BrowserWindow, diagnostics: Diagnostics): void {
  window.on("unresponsive", () => {
    diagnostics.record("renderer_status", { status: "unresponsive" });
  });
  window.on("responsive", () => {
    diagnostics.record("renderer_status", { status: "responsive" });
  });
  window.webContents.on("did-fail-load", (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    diagnostics.record("load_failure", {
      error_code: errorCode,
      kind: navigationKind(validatedURL),
    });
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    diagnostics.record("renderer_status", {
      status: "gone",
      reason: normalizeRendererReason(details.reason),
      exit_code: details.exitCode,
    });
  });
}

function configureDownloads(window: BrowserWindow, diagnostics: Diagnostics): void {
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

function createTray(icon: NativeImage, controller: WindowController, diagnostics: Diagnostics): Tray {
  const tray = new Tray(icon.resize({ width: 22, height: 22 }));
  tray.setToolTip("Missive Desktop for Linux (Unofficial)");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show Missive", click: () => controller.show() },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        controller.beginQuit();
        app.quit();
      },
    },
  ]));
  tray.on("click", () => {
    diagnostics.record("window", { action: "tray-activate" });
    controller.show();
  });
  return tray;
}

// A garbage-collected Tray disappears from the panel, so hold it until exit.
const retained: { tray?: Tray } = {};

const initialValidation = parseLaunchInvocation(userArgs(process.argv));
if (!initialValidation.ok) {
  app.exit(2);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const diagnostics = initializeDiagnostics(path.join(app.getPath("userData"), "logs"));
  const controller = new WindowController({ diagnostics, homeUrl: MISSIVE_URL });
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
    controller.handleSecondInstance(parseLaunchInvocation(userArgs(argv)));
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

    const window = new BrowserWindow({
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

    controller.attach(window);
    recordRendererHealth(window, diagnostics);
    configureNavigationHandlers(window.webContents, {
      openExternal: (url) => openExternalSafely(url, diagnostics),
      recordNavigation: (kind, outcome) => diagnostics.record("navigation", { kind, outcome }),
      recover: () => {
        void controller.loadHome();
      },
      routeInternal: (url) => {
        void controller.route(url);
      },
    });
    configureContextMenu(window, {
      buildMenu: (template) => Menu.buildFromTemplate(template),
      openExternal: (url) => openExternalSafely(url, diagnostics),
      routeInternal: (url) => {
        void controller.route(url);
      },
      writeClipboard: (text) => clipboard.writeText(text),
    });
    configureDownloads(window, diagnostics);
    configurePermissionHandlers(window.webContents.session, window.webContents);
    retained.tray = createTray(icon, controller, diagnostics);

    await controller.start(initialValidation.invocation);
  }).catch(() => {
    diagnostics.record("main_failure", { source: "startup" });
    controller.recordStop("startup-failure");
    app.exit(1);
  });

  app.on("window-all-closed", () => {
    if (controller.quitting) app.quit();
  });

  app.on("before-quit", () => {
    controller.beginQuit();
  });

  // Not before-quit: the page can still veto the quit at that point.
  app.on("quit", () => {
    controller.recordStop("quit");
  });
}
