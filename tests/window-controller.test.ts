import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Diagnostics } from "../src/diagnostics.js";
import { WindowController } from "../src/window-controller.js";

// The real module loads the electron package, which downloads its binary on first use.
vi.mock("electron-log/main", () => ({ default: {} }));

const HOME = "https://mail.missiveapp.com/";

class FakeWindow extends EventEmitter {
  webContents = new EventEmitter();
  calls: string[] = [];
  minimized = false;
  destroyed = false;
  loadURL = vi.fn((_url: string): Promise<void> => Promise.resolve());
  isDestroyed(): boolean { return this.destroyed; }
  isMinimized(): boolean { return this.minimized; }
  restore(): void { this.calls.push("restore"); }
  show(): void { this.calls.push("show"); }
  hide(): void { this.calls.push("hide"); }
  moveTop(): void { this.calls.push("moveTop"); }
  focus(): void { this.calls.push("focus"); }

  requestClose(): boolean {
    const preventDefault = vi.fn();
    this.emit("close", { preventDefault });
    return preventDefault.mock.calls.length === 0;
  }
}

let window: FakeWindow;
let records: Array<[string, unknown]>;
let controller: WindowController;

beforeEach(() => {
  window = new FakeWindow();
  records = [];
  const diagnostics: Diagnostics = { record: (event, fields) => { records.push([event, fields]); } };
  controller = new WindowController({ diagnostics, homeUrl: HOME });
});

function attach(): void {
  controller.attach(window as unknown as BrowserWindow);
}

describe("showing", () => {
  it("remembers a show requested before the window exists, even for a hidden launch", async () => {
    controller.show();
    expect(records).toEqual([]);

    attach();
    await controller.start({ mode: "hidden" });
    expect(window.calls).toEqual(["show", "moveTop", "focus"]);
  });

  it("restores a minimized window first", () => {
    attach();
    window.minimized = true;
    controller.show();
    expect(window.calls).toEqual(["restore", "show", "moveTop", "focus"]);
  });

  it("leaves a destroyed window alone", async () => {
    attach();
    window.destroyed = true;
    controller.show();
    await controller.loadHome();
    expect(window.calls).toEqual([]);
    expect(window.loadURL).not.toHaveBeenCalled();
  });
});

describe("routing", () => {
  it("prefers a link that arrived before start over the launch link", async () => {
    await controller.route("missive://mail.missiveapp.com/#newer");
    attach();
    await controller.start({ mode: "normal", url: "missive://mail.missiveapp.com/#launch" });
    window.webContents.emit("did-stop-loading");

    expect(window.loadURL.mock.calls).toEqual([[HOME], [`${HOME}#newer`]]);
  });

  it("does not show the window when a link fails to load", async () => {
    attach();
    window.webContents.emit("did-stop-loading");
    window.loadURL.mockRejectedValueOnce(new Error("offline"));
    await controller.route(`${HOME}#x`);

    expect(window.calls).toEqual([]);
    expect(records).toEqual([["navigation", { kind: "internal", outcome: "failed" }]]);
  });

  it("blocks links outside Missive and records only their category", async () => {
    attach();
    window.webContents.emit("did-stop-loading");
    await controller.route("https://example.com/private");

    expect(window.loadURL).not.toHaveBeenCalled();
    expect(records).toEqual([["navigation", { kind: "ordinary-external", outcome: "blocked" }]]);
  });

  it("still shows the window for a rejected second launch", () => {
    attach();
    controller.handleSecondInstance({ ok: false, error: "unknown option" });
    expect(window.calls).toContain("show");
    expect(records[0]).toEqual(["second_instance", { action: "rejected" }]);
  });
});

describe("quitting", () => {
  it("closes only while quitting and returns to the tray after a veto", () => {
    attach();
    expect(window.requestClose()).toBe(false);
    expect(window.calls).toEqual(["hide"]);

    controller.beginQuit();
    expect(controller.quitting).toBe(true);
    expect(window.requestClose()).toBe(true);

    window.webContents.emit("will-prevent-unload", {});
    expect(controller.quitting).toBe(false);
    expect(window.requestClose()).toBe(false);
  });

  it("records only the first stop reason", () => {
    controller.recordStop("startup-failure");
    controller.recordStop("quit");
    expect(records).toEqual([["app_stop", { reason: "startup-failure" }]]);
  });
});
