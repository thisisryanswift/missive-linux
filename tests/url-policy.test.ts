import { describe, expect, it } from "vitest";
import { classifyUrl } from "../src/url-policy.js";

describe("classifyUrl", () => {
  it("converts valid Missive deep links", () => {
    expect(classifyUrl("missive://mail.missiveapp.com/#inbox")).toEqual({
      action: "missive-internal",
      url: "https://mail.missiveapp.com/#inbox",
    });
    expect(classifyUrl("missive://mail.missiveapp.com/path?q=1#item")).toEqual({
      action: "missive-internal",
      url: "https://mail.missiveapp.com/path?q=1#item",
    });
    expect(classifyUrl("missive://MAIL.MISSIVEAPP.COM/caf%C3%A9?q=%E2%9C%93#r%C3%A9sum%C3%A9")).toEqual({
      action: "missive-internal",
      url: "https://mail.missiveapp.com/caf%C3%A9?q=%E2%9C%93#r%C3%A9sum%C3%A9",
    });
  });

  it("accepts only the exact canonical Missive origin", () => {
    expect(classifyUrl("https://mail.missiveapp.com/#inbox").action).toBe("missive-internal");
    expect(classifyUrl("https://mail.missiveapp.com.evil.example/").action).toBe("ordinary-external");
    expect(classifyUrl("https://user@mail.missiveapp.com/").action).toBe("deny");
    expect(classifyUrl("https://user:secret@mail.missiveapp.com/").action).toBe("deny"); // pragma: allowlist secret
    expect(classifyUrl("https://mail.missiveapp.com:444/").action).toBe("deny");
    expect(classifyUrl("missive://user@mail.missiveapp.com/").action).toBe("deny");
    expect(classifyUrl("missive://mail.missiveapp.com:443/").action).toBe("deny");
  });

  it("recognizes only numbered Missive attachment hosts", () => {
    expect(classifyUrl("https://attachments-1.missiveapp.com/file.pdf").action).toBe("attachment-external");
    expect(classifyUrl("https://attachments-123.missiveapp.com/file.pdf").action).toBe("attachment-external");
    expect(classifyUrl("https://attachments-x.missiveapp.com/file.pdf").action).toBe("ordinary-external");
    expect(classifyUrl("https://attachments-1.missiveapp.com.evil.example/file.pdf").action).toBe("ordinary-external");
    expect(classifyUrl("http://attachments-1.missiveapp.com/file.pdf").action).toBe("ordinary-external");
    expect(classifyUrl("https://user@attachments-1.missiveapp.com/file.pdf").action).toBe("deny");
  });

  it("denies malformed and dangerous schemes", () => {
    expect(classifyUrl("not a url").action).toBe("deny");
    expect(classifyUrl("javascript:alert(1)").action).toBe("deny");
    expect(classifyUrl("file:///etc/passwd").action).toBe("deny");
    expect(classifyUrl("mailto:test@example.com").action).toBe("deny");
    expect(classifyUrl("missive://evil.example/").action).toBe("deny");
  });

  it("routes ordinary web URLs externally", () => {
    expect(classifyUrl("https://example.com/").action).toBe("ordinary-external");
    expect(classifyUrl("http://example.com/").action).toBe("ordinary-external");
  });
});
