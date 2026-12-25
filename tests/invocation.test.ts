import { describe, expect, it } from "vitest";
import { filterElectronRuntimeArgs, parseInvocation } from "../src/invocation.js";

describe("filterElectronRuntimeArgs", () => {
  it("removes known Electron switches without hiding unknown options", () => {
    expect(filterElectronRuntimeArgs([
      "--allow-file-access-from-files",
      "--ozone-platform=wayland",
      "--hidden",
      "--wat",
    ])).toEqual(["--hidden", "--wat"]);
  });

  it("preserves near matches for strict invocation validation", () => {
    const args = [
      "--ozone-platform=headless",
      "--ozone-platform",
      "--allow-file-access-from-files=true",
    ];
    expect(filterElectronRuntimeArgs(args)).toEqual(args);
    expect(parseInvocation(filterElectronRuntimeArgs(["--allow-file-access-from-files=true"])).ok).toBe(false);
  });

  it("produces a valid secondary activation with Electron's display server switch", () => {
    for (const platform of ["wayland", "x11"]) {
      expect(parseInvocation(filterElectronRuntimeArgs([`--ozone-platform=${platform}`]))).toEqual({
        ok: true,
        invocation: { mode: "normal" },
      });
    }
  });

  it("retains a deep link regardless of Electron switch position", () => {
    const url = "missive://mail.missiveapp.com/#inbox";
    for (const args of [
      ["--ozone-platform=wayland", url],
      [url, "--ozone-platform=wayland"],
    ]) {
      expect(parseInvocation(filterElectronRuntimeArgs(args))).toEqual({
        ok: true,
        invocation: { mode: "normal", url },
      });
    }
  });
});

describe("parseInvocation", () => {
  it("accepts normal and hidden launches", () => {
    expect(parseInvocation([])).toEqual({ ok: true, invocation: { mode: "normal" } });
    expect(parseInvocation(["--hidden"])).toEqual({ ok: true, invocation: { mode: "hidden" } });
  });

  it("accepts one URL", () => {
    expect(parseInvocation(["missive://mail.missiveapp.com/#inbox"])).toEqual({
      ok: true,
      invocation: { mode: "normal", url: "missive://mail.missiveapp.com/#inbox" },
    });
  });

  it("rejects combining hidden mode with a URL", () => {
    const url = "https://mail.missiveapp.com/#inbox";
    expect(parseInvocation(["--hidden", url]).ok).toBe(false);
    expect(parseInvocation([url, "--hidden"]).ok).toBe(false);
  });

  it("rejects unknown options, combined modes, and multiple URLs", () => {
    expect(parseInvocation(["--wat"]).ok).toBe(false);
    expect(parseInvocation(["--hidden", "--hidden"]).ok).toBe(false);
    expect(parseInvocation(["--reset-profile"]).ok).toBe(false);
    expect(parseInvocation(["https://one.example", "https://two.example"]).ok).toBe(false);
  });
});
