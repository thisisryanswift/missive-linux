import type { Session, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  configurePermissionHandlers,
  isTrustedPermissionOrigin,
  shouldAllowPermission,
} from "../src/permission-policy.js";

describe("isTrustedPermissionOrigin", () => {
  it("accepts only the exact credential-free Missive origin", () => {
    expect(isTrustedPermissionOrigin("https://mail.missiveapp.com/")).toBe(true);
    expect(isTrustedPermissionOrigin("https://mail.missiveapp.com/#inbox")).toBe(true);
    expect(isTrustedPermissionOrigin("http://mail.missiveapp.com/")).toBe(false);
    expect(isTrustedPermissionOrigin("https://mail.missiveapp.com.evil.example/")).toBe(false);
    expect(isTrustedPermissionOrigin("https://user@mail.missiveapp.com/")).toBe(false);
    expect(isTrustedPermissionOrigin("not a URL")).toBe(false);
  });
});

describe("configurePermissionHandlers", () => {
  it("installs matching deny-by-default check and request handlers", () => {
    let checkHandler: any;
    let requestHandler: any;
    const session = {
      setPermissionCheckHandler: vi.fn((handler) => { checkHandler = handler; }),
      setPermissionRequestHandler: vi.fn((handler) => { requestHandler = handler; }),
    };
    const mainWebContents = {} as WebContents;
    configurePermissionHandlers(session as unknown as Session, mainWebContents);

    expect(session.setPermissionCheckHandler).toHaveBeenCalledOnce();
    expect(session.setPermissionRequestHandler).toHaveBeenCalledOnce();
    const mainFrame = { isMainFrame: true };
    expect(checkHandler(mainWebContents, "notifications", "https://mail.missiveapp.com/", mainFrame)).toBe(true);
    expect(checkHandler({}, "notifications", "https://mail.missiveapp.com/", mainFrame)).toBe(false);
    expect(checkHandler(mainWebContents, "media", "https://mail.missiveapp.com/", mainFrame)).toBe(false);
    expect(checkHandler(
      mainWebContents,
      "notifications",
      "https://mail.missiveapp.com/",
      { isMainFrame: false },
    )).toBe(false);

    const allowed = vi.fn();
    requestHandler(
      mainWebContents,
      "notifications",
      allowed,
      { isMainFrame: true, requestingUrl: "https://mail.missiveapp.com/" },
    );
    expect(allowed).toHaveBeenCalledOnce();
    expect(allowed).toHaveBeenCalledWith(true);

    const denied = vi.fn();
    requestHandler(mainWebContents, "notifications", denied, { isMainFrame: true });
    expect(denied).toHaveBeenCalledWith(false);

    const deniedSubframe = vi.fn();
    requestHandler(
      mainWebContents,
      "notifications",
      deniedSubframe,
      { isMainFrame: false, requestingUrl: "https://mail.missiveapp.com/" },
    );
    expect(deniedSubframe).toHaveBeenCalledWith(false);
  });
});

describe("shouldAllowPermission", () => {
  const origin = "https://mail.missiveapp.com/";

  it("allows only notifications and sanitized clipboard writes", () => {
    expect(shouldAllowPermission("notifications", origin)).toBe(true);
    expect(shouldAllowPermission("clipboard-sanitized-write", origin)).toBe(true);
    expect(shouldAllowPermission("clipboard-read", origin)).toBe(false);
    expect(shouldAllowPermission("media", origin)).toBe(false);
    expect(shouldAllowPermission("geolocation", origin)).toBe(false);
  });

  it("denies all permissions outside the exact Missive origin", () => {
    expect(shouldAllowPermission("notifications", "https://evil.example/")).toBe(false);
  });
});
