import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MISSIVE_URL = "https://mail.missiveapp.com/";
const DEEP_LINK = "missive://mail.missiveapp.com/#";

type Recorded = { event: string; fields: Record<string, unknown> };

const state = vi.hoisted(() => ({
  app: undefined as any,
  clipboard: { writeText: vi.fn() },
  menuTemplates: [] as Array<any[]>,
  popup: vi.fn(),
  records: [] as Array<{ event: string; fields: Record<string, unknown> }>,
  shellOpenExternal: vi.fn(() => Promise.resolve()),
  window: undefined as any,
}));

// The real module loads the electron package, which downloads its binary on first use.
vi.mock("electron-log/main", () => ({ default: {} }));

vi.mock("../src/diagnostics.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/diagnostics.js")>(),
  initializeDiagnostics: () => ({
    record: (event: string, fields: Record<string, unknown>) => state.records.push({ event, fields }),
  }),
}));

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");

  class FakeWebContents extends Emitter {
    session = Object.assign(new Emitter(), {
      addWordToSpellCheckerDictionary: () => true,
      setPermissionCheckHandler: () => {},
      setPermissionRequestHandler: () => {},
    });
    copyImageAt(): void {}
    replaceMisspelling(): void {}
    setWindowOpenHandler(): void {}
  }

  class FakeWindow extends Emitter {
    webContents = new FakeWebContents();
    visible = false;
    pendingLoads: Array<{ url: string; resolve: () => void; reject: (error: Error) => void }> = [];
    loadedUrls: string[] = [];
    constructor() {
      super();
      state.window = this;
    }
    isDestroyed(): boolean { return false; }
    isMinimized(): boolean { return false; }
    restore(): void {}
    show(): void { this.visible = true; }
    hide(): void { this.visible = false; }
    moveTop(): void {}
    focus(): void {}
    loadURL(url: string): Promise<void> {
      this.loadedUrls.push(url);
      return new Promise((resolve, reject) => this.pendingLoads.push({ url, resolve, reject }));
    }
  }

  class FakeTray extends Emitter {
    setToolTip(): void {}
    setContextMenu(): void {}
  }

  state.app = Object.assign(new Emitter(), {
    isPackaged: true,
    exit: vi.fn(),
    quit: vi.fn(),
    setName: () => {},
    setDesktopName: () => {},
    setPath: () => {},
    getPath: () => "/nonexistent",
    getVersion: () => "0.0.0",
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
  });

  return {
    app: state.app,
    BrowserWindow: FakeWindow,
    clipboard: state.clipboard,
    Menu: {
      buildFromTemplate: (template: any[]) => {
        state.menuTemplates.push(template);
        return { popup: state.popup };
      },
    },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize: () => ({}) }) },
    shell: { openExternal: state.shellOpenExternal },
    Tray: FakeTray,
  };
});

const originalArgv = process.argv;
const originalMonitors = process.listeners("uncaughtExceptionMonitor");

async function flush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

async function launch(...args: string[]): Promise<void> {
  process.argv = ["missive-linux", ...args];
  await import("../src/main.js");
  await flush();
}

function secondInstance(...args: string[]): void {
  state.app.emit("second-instance", {}, ["missive-linux", ...args]);
}

async function finishLoad(): Promise<void> {
  state.window.webContents.emit("did-finish-load");
  state.window.pendingLoads.shift().resolve();
  state.window.webContents.emit("did-stop-loading");
  await flush();
}

function closeWindow(): { prevented: boolean } {
  const event = { prevented: false, preventDefault() { this.prevented = true; } };
  state.window.emit("close", event);
  return event;
}

function recorded(event: string): Array<Recorded["fields"]> {
  return state.records.filter((record) => record.event === event).map((record) => record.fields);
}

beforeEach(() => {
  vi.resetModules();
  state.app?.removeAllListeners();
  state.clipboard.writeText.mockClear();
  state.menuTemplates.length = 0;
  state.popup.mockClear();
  state.records.length = 0;
  state.shellOpenExternal.mockClear();
  state.window = undefined;
});

afterEach(() => {
  process.argv = originalArgv;
  for (const listener of process.listeners("uncaughtExceptionMonitor")) {
    if (!originalMonitors.includes(listener)) (process as EventEmitter).off("uncaughtExceptionMonitor", listener);
  }
});

describe("startup", () => {
  it("exits with status 2 without opening a window for a rejected invocation", async () => {
    await launch("--wat");
    expect(state.app.exit).toHaveBeenCalledWith(2);
    expect(state.window).toBeUndefined();
  });

  it("shows a normal launch and keeps a hidden launch hidden until reactivated", async () => {
    await launch("--hidden");
    await finishLoad();
    expect(state.window.visible).toBe(false);

    secondInstance();
    expect(state.window.visible).toBe(true);
  });

  it("shows the window even when the first load fails", async () => {
    await launch();
    state.window.pendingLoads.shift().reject(new Error("offline"));
    await flush();
    expect(state.window.visible).toBe(true);
    expect(recorded("navigation")).toEqual([{ kind: "internal", outcome: "failed" }]);
  });
});

describe("deep links", () => {
  it("routes the initial link only once the first load has settled", async () => {
    await launch(`${DEEP_LINK}initial`);
    expect(state.window.loadedUrls).toEqual([MISSIVE_URL]);

    // Electron rejects a same-document loadURL issued before loading stops.
    state.window.webContents.emit("did-finish-load");
    state.window.pendingLoads.shift().resolve();
    await flush();
    expect(state.window.loadedUrls).toEqual([MISSIVE_URL]);

    state.window.webContents.emit("did-stop-loading");
    expect(state.window.loadedUrls).toEqual([MISSIVE_URL, `${MISSIVE_URL}#initial`]);
  });

  it("opens only the newest link received while starting", async () => {
    await launch(`${DEEP_LINK}initial`);
    secondInstance(`${DEEP_LINK}second`);
    secondInstance(`${DEEP_LINK}third`);
    await finishLoad();
    // Hash navigation stops loading without another did-finish-load.
    state.window.webContents.emit("did-stop-loading");
    await flush();

    expect(state.window.loadedUrls).toEqual([MISSIVE_URL, `${MISSIVE_URL}#third`]);
  });

  it("does not replay a startup link after a later reload", async () => {
    await launch();
    secondInstance(`${DEEP_LINK}first`);
    secondInstance(`${DEEP_LINK}second`);
    await finishLoad();
    const before = [...state.window.loadedUrls];

    state.window.webContents.emit("did-finish-load");
    state.window.webContents.emit("did-stop-loading");
    expect(state.window.loadedUrls).toEqual(before);
  });

  it("routes links from later launches and rejects foreign ones", async () => {
    await launch();
    await finishLoad();
    secondInstance(`${DEEP_LINK}later`);
    secondInstance("https://example.com/");

    expect(state.window.loadedUrls).toEqual([MISSIVE_URL, `${MISSIVE_URL}#later`]);
    expect(recorded("second_instance")).toEqual([{ action: "internal-route" }, { action: "rejected" }]);
  });
});

describe("closing and quitting", () => {
  it("hides to the tray on close and closes once quitting", async () => {
    await launch();
    await finishLoad();
    expect(closeWindow().prevented).toBe(true);
    expect(state.window.visible).toBe(false);

    state.app.emit("before-quit");
    expect(closeWindow().prevented).toBe(false);
  });

  it("restores close-to-tray when the page vetoes a quit", async () => {
    await launch();
    await finishLoad();
    state.app.emit("before-quit");
    expect(closeWindow().prevented).toBe(false);
    state.window.webContents.emit("will-prevent-unload", {});

    expect(closeWindow().prevented).toBe(true);
    expect(recorded("app_stop")).toEqual([]);

    state.app.emit("before-quit");
    expect(closeWindow().prevented).toBe(false);
    state.app.emit("quit", {}, 0);
    expect(recorded("app_stop")).toEqual([{ reason: "quit" }]);
  });

  it("records only the startup failure when startup exits the app", async () => {
    state.app.exit.mockImplementationOnce(() => state.app.emit("quit", {}, 1));
    state.app.whenReady = () => Promise.reject(new Error("no display"));
    await launch();
    state.app.whenReady = () => Promise.resolve();

    expect(state.app.exit).toHaveBeenLastCalledWith(1);
    expect(recorded("app_stop")).toEqual([{ reason: "startup-failure" }]);
  });
});

describe("context menu", () => {
  it("opens and copies links through the main process context menu handler", async () => {
    await launch();
    await finishLoad();
    state.menuTemplates.length = 0;

    state.window.webContents.emit("context-menu", {}, {
      x: 100,
      y: 200,
      linkURL: "https://example.com/article",
      srcURL: "",
      mediaType: "none",
      hasImageContents: false,
      isEditable: false,
      selectionText: "",
      misspelledWord: "",
      dictionarySuggestions: [],
      editFlags: {
        canUndo: false,
        canRedo: false,
        canCut: false,
        canCopy: false,
        canPaste: false,
        canDelete: false,
        canSelectAll: false,
        canEditRichly: false,
      },
    });

    expect(state.popup).toHaveBeenCalledWith({ window: state.window });
    const template = state.menuTemplates.at(-1);
    expect(template?.map((item) => item.label)).toEqual([
      "Open Link in Browser",
      "Copy Link Address",
    ]);

    template?.[0]?.click();
    template?.[1]?.click();
    await flush();

    expect(state.shellOpenExternal).toHaveBeenCalledWith("https://example.com/article");
    expect(state.clipboard.writeText).toHaveBeenCalledWith("https://example.com/article");
  });
});
