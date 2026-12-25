import { describe, expect, it } from "vitest";
import {
  isAllowedDownloadUrl,
  isTrustedDownloadSource,
  sanitizeSuggestedFilename,
  shouldAllowDownload,
} from "../src/download-policy.js";

describe("isTrustedDownloadSource", () => {
  it("accepts only the exact Missive HTTPS origin", () => {
    expect(isTrustedDownloadSource("https://mail.missiveapp.com/#inbox")).toBe(true);
    expect(isTrustedDownloadSource("http://mail.missiveapp.com/")).toBe(false);
    expect(isTrustedDownloadSource("https://mail.missiveapp.com.evil.example/")).toBe(false);
    expect(isTrustedDownloadSource("https://mail.missiveapp.com:444/")).toBe(false);
    expect(isTrustedDownloadSource("https://user@mail.missiveapp.com/")).toBe(false);
    expect(isTrustedDownloadSource("not a URL")).toBe(false);
  });
});

describe("isAllowedDownloadUrl", () => {
  it("allows exact Missive, attachment, and Missive blob URLs", () => {
    expect(isAllowedDownloadUrl("https://attachments-1.missiveapp.com/file.pdf")).toBe(true);
    expect(isAllowedDownloadUrl("https://mail.missiveapp.com/download")).toBe(true);
    expect(isAllowedDownloadUrl("blob:https://mail.missiveapp.com/id")).toBe(true);
  });

  it("rejects insecure, credentialed, foreign blob, and malformed URLs", () => {
    expect(isAllowedDownloadUrl("http://cdn.example/file.pdf")).toBe(false);
    expect(isAllowedDownloadUrl("https://cdn.example/file.pdf")).toBe(false);
    expect(isAllowedDownloadUrl("https://user@cdn.example/file.pdf")).toBe(false);
    expect(isAllowedDownloadUrl("blob:https://evil.example/id")).toBe(false);
    expect(isAllowedDownloadUrl("data:text/plain,hello")).toBe(false);
    expect(isAllowedDownloadUrl("not a URL")).toBe(false);
  });
});

describe("shouldAllowDownload", () => {
  const source = "https://mail.missiveapp.com/#inbox";
  const chain = [
    "https://mail.missiveapp.com/download",
    "https://attachments-1.missiveapp.com/file.pdf",
  ];

  it("requires a trusted source, user gesture, and non-empty safe URL chain", () => {
    expect(shouldAllowDownload(source, chain, true)).toBe(true);
    expect(shouldAllowDownload(undefined, chain, true)).toBe(false);
    expect(shouldAllowDownload("https://evil.example", chain, true)).toBe(false);
    expect(shouldAllowDownload(source, chain, false)).toBe(false);
    expect(shouldAllowDownload(source, [], true)).toBe(false);
    expect(shouldAllowDownload(source, [...chain, "http://evil.example"], true)).toBe(false);
  });
});

describe("sanitizeSuggestedFilename", () => {
  it("removes directory components for Unix and Windows paths", () => {
    expect(sanitizeSuggestedFilename("../../report.pdf")).toBe("report.pdf");
    expect(sanitizeSuggestedFilename("..\\..\\report.pdf")).toBe("report.pdf");
  });

  it("removes control characters and supplies a fallback", () => {
    expect(sanitizeSuggestedFilename(" report\u0000.pdf ")).toBe("report.pdf");
    expect(sanitizeSuggestedFilename("report\u202egnp.exe")).toBe("reportgnp.exe");
    expect(sanitizeSuggestedFilename("..")).toBe("download");
    expect(sanitizeSuggestedFilename("/")).toBe("download");
  });

  it("limits filenames to a safe UTF-8 byte length", () => {
    expect(Buffer.byteLength(sanitizeSuggestedFilename("é".repeat(200)))).toBeLessThanOrEqual(200);
  });

  it("keeps the extension when shortening a long filename", () => {
    const shortened = sanitizeSuggestedFilename(`${"é".repeat(200)}.pdf`);
    expect(shortened).toBe(`${"é".repeat(98)}.pdf`);
    expect(Buffer.byteLength(sanitizeSuggestedFilename(`a.${"b".repeat(300)}`))).toBe(200);
  });
});
