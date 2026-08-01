import path from "node:path";
import { app, BrowserWindow, dialog, Menu, nativeImage, shell, Tray } from "electron";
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
let externalPromptOpen = false;
const pendingUrls: string[] = [];

app.setName("Missive Desktop for Linux (Unofficial)");
app.setDesktopName("missive-linux.desktop");
app.setPath("userData", path.join(app.getPath("home"), ".config", "missive-linux"));

function userArgs(argv: readonly string[]): string[] {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return filterElectronRuntimeArgs(args);
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    showRequested = true;
    return;
  }
  showRequested = false;
  console.info("[window-show] restoring existing window");
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.moveTop();
  mainWindow.focus();
}

function openExternalSafely(url: string): void {
  void shell.openExternal(url).catch(() => {
    console.error("[external] failed to open system handler");
  });
}

async function confirmExternal(url: string): Promise<void> {
  if (externalPromptOpen || !mainWindow || mainWindow.isDestroyed()) return;
  externalPromptOpen = true;
  try {
    const result = await dialog.showMessageBox(mainWindow, {
      buttons: ["Open in Browser", "Cancel"],
      cancelId: 1,
      defaultId: 1,
      detail: url,
      message: "Open this link in your system browser?",
      noLink: true,
      type: "question",
    });
    if (result.response === 0) openExternalSafely(url);
  } finally {
    externalPromptOpen = false;
  }
}

async function loadMainUrl(url: string): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  try {
    await mainWindow.loadURL(url);
    return true;
  } catch {
    console.error("[navigation] load failed");
    return false;
  }
}

async function routeUrl(raw: string): Promise<void> {
  const decision = classifyUrl(raw);
  if (decision.action === "missive-internal") {
    if (!rendererReady || !mainWindow) {
      pendingUrls.push(decision.url);
      return;
    }
    if (await loadMainUrl(decision.url)) showWindow();
    return;
  }

  if (decision.action === "attachment-external" || decision.action === "ordinary-external") {
    openExternalSafely(decision.url);
  }
}

function handleInvocation(args: readonly string[], initial: boolean): boolean {
  const result = parseLaunchInvocation(args);
  if (!result.ok) {
    console.error(`[invocation-rejected] ${result.error}`);
    return false;
  }

  if (result.invocation.url) void routeUrl(result.invocation.url);
  if (!initial || result.invocation.mode !== "hidden") showWindow();
  return true;
}

function configureDownloads(window: BrowserWindow): void {
  window.webContents.session.on("will-download", (_event, item, webContents) => {
    const urlChain = item.getURLChain();
    if (!shouldAllowDownload(webContents?.getURL(), urlChain, item.hasUserGesture())) {
      console.error("[download] rejected by policy");
      item.cancel();
      return;
    }

    const filename = sanitizeSuggestedFilename(item.getFilename());
    item.setSaveDialogOptions({
      defaultPath: path.join(app.getPath("downloads"), filename),
    });
    item.once("done", (_doneEvent, state) => {
      console.info(`[download] ${state}`);
    });
  });
}

const initialArgs = userArgs(process.argv);
const initialValidation = parseLaunchInvocation(initialArgs);
if (!initialValidation.ok) {
  console.error(`[invocation-rejected] ${initialValidation.error}`);
  app.exit(2);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    console.info("[second-instance] received activation");
    if (!handleInvocation(userArgs(argv), false)) showWindow();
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
      console.info("[window-close] hiding to tray");
      event.preventDefault();
      mainWindow?.hide();
    });

    configureNavigationHandlers(mainWindow.webContents, {
      confirmExternal: (url) => {
        void confirmExternal(url);
      },
      log: (message) => console.error(message),
      recover: () => {
        void loadMainUrl(MISSIVE_URL);
      },
      routeInternal: (url) => {
        void routeUrl(url);
      },
    });

    mainWindow.webContents.on("did-finish-load", () => {
      rendererReady = true;
      const next = pendingUrls.shift();
      if (next) void routeUrl(next);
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
    tray.on("click", showWindow);

    await loadMainUrl(MISSIVE_URL);
    handleInvocation(initialArgs, true);
    if (showRequested) showWindow();
  }).catch(() => {
    console.error("[startup] application initialization failed");
    app.exit(1);
  });

  app.on("window-all-closed", () => {
    if (quitting) app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
  });
}
