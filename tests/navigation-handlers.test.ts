import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { configureNavigationHandlers } from "../src/navigation-handlers.js";

type WindowOpenDetails = {
  disposition: "background-tab" | "default" | "foreground-tab" | "new-window" | "other";
  url: string;
};

class FakeWebContents {
  handlers = new Map<string, (...args: any[]) => void>();
  windowOpenHandler?: (details: WindowOpenDetails) => { action: string };

  on(event: string, handler: (...args: any[]) => void): this {
    this.handlers.set(event, handler);
    return this;
  }

  setWindowOpenHandler(handler: (details: WindowOpenDetails) => { action: string }): void {
    this.windowOpenHandler = handler;
  }

  emit(event: string, ...args: any[]): void {
    this.handlers.get(event)?.(...args);
  }
}

function navigationEvent(url: string, isMainFrame = true) {
  return { isMainFrame, preventDefault: vi.fn(), url };
}

describe("configureNavigationHandlers", () => {
  it("allows internal navigation and blocks untrusted subframes and redirects", () => {
    const contents = new FakeWebContents();
    const openExternal = vi.fn();
    const recordNavigation = vi.fn();
    configureNavigationHandlers(contents as unknown as WebContents, {
      openExternal,
      recordNavigation,
      recover: vi.fn(),
      routeInternal: vi.fn(),
    });

    const internal = navigationEvent("https://mail.missiveapp.com/#inbox");
    contents.emit("will-navigate", internal);
    expect(internal.preventDefault).not.toHaveBeenCalled();

    const subframe = navigationEvent("https://evil.example/", false);
    contents.emit("will-frame-navigate", subframe);
    expect(subframe.preventDefault).toHaveBeenCalledOnce();

    const redirect = navigationEvent("https://example.com/");
    contents.emit("will-redirect", redirect);
    expect(redirect.preventDefault).toHaveBeenCalledOnce();
    expect(openExternal).not.toHaveBeenCalled();
    expect(recordNavigation).toHaveBeenCalledWith("ordinary-external", "blocked");
  });

  it("blocks external navigation and opens one eligible popup after a recent gesture", () => {
    let time = 1_000;
    const contents = new FakeWebContents();
    const openExternal = vi.fn();
    const recordNavigation = vi.fn();
    configureNavigationHandlers(contents as unknown as WebContents, {
      now: () => time,
      openExternal,
      recordNavigation,
      recover: vi.fn(),
      routeInternal: vi.fn(),
    });

    const blocked = navigationEvent("https://example.com/");
    contents.emit("will-navigate", blocked);
    expect(blocked.preventDefault).toHaveBeenCalledOnce();
    expect(openExternal).not.toHaveBeenCalled();

    contents.emit("before-mouse-event", {}, { type: "mouseDown" });
    const allowed = navigationEvent("https://example.com/");
    contents.emit("will-navigate", allowed);
    expect(openExternal).not.toHaveBeenCalled();

    expect(contents.windowOpenHandler?.({
      disposition: "foreground-tab",
      url: "https://example.com/",
    })).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledOnce();
    expect(openExternal).toHaveBeenCalledWith("https://example.com/");

    expect(contents.windowOpenHandler?.({
      disposition: "foreground-tab",
      url: "https://second.example/",
    })).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledOnce();

    contents.emit("before-input-event", {}, { key: "x", type: "keyDown" });
    expect(contents.windowOpenHandler?.({
      disposition: "foreground-tab",
      url: "https://second.example/",
    })).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledOnce();

    contents.emit("before-input-event", {}, { key: "Enter", type: "keyDown" });
    time += 751;
    expect(contents.windowOpenHandler?.({
      disposition: "foreground-tab",
      url: "https://second.example/",
    })).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledOnce();
    expect(recordNavigation).toHaveBeenCalledWith("ordinary-external", "blocked");
  });

  it("opens eligible attachment and ordinary URLs for every supported disposition and gesture", () => {
    const contents = new FakeWebContents();
    const openExternal = vi.fn();
    configureNavigationHandlers(contents as unknown as WebContents, {
      openExternal,
      recordNavigation: vi.fn(),
      recover: vi.fn(),
      routeInternal: vi.fn(),
    });

    contents.emit("before-input-event", {}, { key: " ", type: "keyDown" });
    contents.windowOpenHandler?.({
      disposition: "background-tab",
      url: "https://attachments-1.missiveapp.com/file.pdf",
    });
    contents.emit("before-input-event", {}, { key: "Enter", type: "keyDown" });
    contents.windowOpenHandler?.({
      disposition: "new-window",
      url: "https://example.com/",
    });

    expect(openExternal).toHaveBeenNthCalledWith(1, "https://attachments-1.missiveapp.com/file.pdf");
    expect(openExternal).toHaveBeenNthCalledWith(2, "https://example.com/");
  });

  it("rejects script-style popup dispositions even after a gesture", () => {
    const contents = new FakeWebContents();
    const openExternal = vi.fn();
    const recordNavigation = vi.fn();
    configureNavigationHandlers(contents as unknown as WebContents, {
      openExternal,
      recordNavigation,
      recover: vi.fn(),
      routeInternal: vi.fn(),
    });

    contents.emit("before-mouse-event", {}, { type: "mouseDown" });
    expect(contents.windowOpenHandler?.({
      disposition: "default",
      url: "https://example.com/",
    })).toEqual({ action: "deny" });
    expect(openExternal).not.toHaveBeenCalled();
    expect(recordNavigation).toHaveBeenCalledWith("ordinary-external", "blocked");
  });

  it("blocks denied URLs even after a gesture and eligible popup disposition", () => {
    const contents = new FakeWebContents();
    const openExternal = vi.fn();
    const recordNavigation = vi.fn();
    configureNavigationHandlers(contents as unknown as WebContents, {
      openExternal,
      recordNavigation,
      recover: vi.fn(),
      routeInternal: vi.fn(),
    });

    for (const url of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "not a url",
      "https://user:secret@example.com/", // pragma: allowlist secret
    ]) {
      contents.emit("before-mouse-event", {}, { type: "mouseDown" });
      expect(contents.windowOpenHandler?.({
        disposition: "foreground-tab",
        url,
      })).toEqual({ action: "deny" });
    }

    expect(openExternal).not.toHaveBeenCalled();
    expect(recordNavigation).toHaveBeenCalledTimes(4);
    expect(recordNavigation).toHaveBeenCalledWith("denied", "blocked");
  });

  it("routes internal popups and recovers an unexpected final origin", () => {
    const contents = new FakeWebContents();
    const openExternal = vi.fn();
    const recordNavigation = vi.fn();
    const recover = vi.fn();
    const routeInternal = vi.fn();
    configureNavigationHandlers(contents as unknown as WebContents, {
      openExternal,
      recordNavigation,
      recover,
      routeInternal,
    });

    expect(contents.windowOpenHandler?.({
      disposition: "default",
      url: "missive://mail.missiveapp.com/#inbox",
    })).toEqual({ action: "deny" });
    expect(routeInternal).toHaveBeenCalledWith("https://mail.missiveapp.com/#inbox");
    expect(openExternal).not.toHaveBeenCalled();

    contents.emit("did-navigate", {}, "https://evil.example/");
    expect(recover).toHaveBeenCalledOnce();
    expect(recordNavigation).toHaveBeenCalledWith("ordinary-external", "failed");
  });
});
