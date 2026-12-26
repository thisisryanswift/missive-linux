import type { BrowserWindow } from "electron";
import type { Diagnostics } from "./diagnostics.js";
import type { Invocation, InvocationResult } from "./invocation.js";
import { navigationKind } from "./navigation-handlers.js";
import { classifyUrl } from "./url-policy.js";

type ControllerOptions = {
  diagnostics: Diagnostics;
  homeUrl: string;
};

/**
 * Owns the single main window and everything that depends on where the app is
 * in its life: starting, ready, hidden to the tray, or quitting.
 */
export class WindowController {
  readonly #diagnostics: Diagnostics;
  readonly #homeUrl: string;
  #window: BrowserWindow | null = null;
  #rendererReady = false;
  #showRequested = false;
  #pendingUrl: string | null = null;
  #quitting = false;
  #stopRecorded = false;

  constructor({ diagnostics, homeUrl }: ControllerOptions) {
    this.#diagnostics = diagnostics;
    this.#homeUrl = homeUrl;
  }

  get quitting(): boolean {
    return this.#quitting;
  }

  /** Takes ownership of the window. Call once, before {@link start}. */
  attach(window: BrowserWindow): void {
    this.#window = window;

    window.on("close", (event) => {
      if (this.#quitting) return;
      this.#diagnostics.record("window", { action: "close-request" });
      event.preventDefault();
      window.hide();
      this.#diagnostics.record("window", { action: "hide" });
    });
    // Not did-finish-load: loadURL rejects hash navigations until loading stops.
    window.webContents.on("did-stop-loading", () => {
      this.#rendererReady = true;
      const next = this.#pendingUrl;
      this.#pendingUrl = null;
      if (next) void this.route(next);
    });
    window.webContents.on("will-prevent-unload", () => {
      // The page vetoed the quit, so the app keeps running with close-to-tray.
      this.#quitting = false;
    });
  }

  /** Loads Missive, then shows the window unless this is a hidden launch. */
  async start({ mode, url }: Invocation): Promise<void> {
    // A link from a second launch may already be pending and is newer than ours.
    if (url && !this.#pendingUrl) this.#pendingUrl = url;
    await this.loadHome();
    if (mode !== "hidden" || this.#showRequested) this.show();
  }

  /** Shows and focuses the window, or remembers to once startup completes. */
  show(): void {
    const window = this.#liveWindow();
    if (!window) {
      this.#showRequested = true;
      return;
    }
    this.#showRequested = false;
    this.#diagnostics.record("window", { action: "show" });
    if (window.isMinimized()) window.restore();
    window.show();
    window.moveTop();
    window.focus();
  }

  async loadHome(): Promise<void> {
    await this.#load(this.#homeUrl);
  }

  /** Opens an internal link, holding the newest one until the page can take it. */
  async route(raw: string): Promise<void> {
    const decision = classifyUrl(raw);
    if (decision.action !== "missive-internal") {
      this.#diagnostics.record("navigation", { kind: navigationKind(raw), outcome: "blocked" });
      return;
    }
    if (!this.#rendererReady) {
      this.#pendingUrl = decision.url;
      return;
    }
    if (await this.#load(decision.url)) {
      this.#diagnostics.record("navigation", { kind: "internal", outcome: "routed" });
      this.show();
    }
  }

  handleSecondInstance(result: InvocationResult): void {
    if (!result.ok) {
      this.#diagnostics.record("second_instance", { action: "rejected" });
    } else {
      const { url } = result.invocation;
      this.#diagnostics.record("second_instance", { action: url ? "internal-route" : "show" });
      if (url) void this.route(url);
    }
    this.show();
  }

  /** Lets the window close. The page can still veto until {@link recordStop}. */
  beginQuit(): void {
    this.#quitting = true;
  }

  /** Records why the app stopped. Only the first reason counts. */
  recordStop(reason: "quit" | "startup-failure"): void {
    if (this.#stopRecorded) return;
    this.#stopRecorded = true;
    this.#diagnostics.record("app_stop", { reason });
  }

  #liveWindow(): BrowserWindow | null {
    return this.#window && !this.#window.isDestroyed() ? this.#window : null;
  }

  async #load(url: string): Promise<boolean> {
    const window = this.#liveWindow();
    if (!window) return false;
    try {
      await window.loadURL(url);
      return true;
    } catch {
      this.#diagnostics.record("navigation", { kind: navigationKind(url), outcome: "failed" });
      return false;
    }
  }
}
