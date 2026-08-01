import { describe, expect, it } from "vitest";
import { parseLaunchInvocation } from "../src/launch-policy.js";

describe("parseLaunchInvocation", () => {
  it("accepts normal, hidden, and canonical Missive launches", () => {
    expect(parseLaunchInvocation([]).ok).toBe(true);
    expect(parseLaunchInvocation(["--hidden"]).ok).toBe(true);
    expect(parseLaunchInvocation(["https://mail.missiveapp.com/#inbox"]).ok).toBe(true);
    expect(parseLaunchInvocation(["missive://mail.missiveapp.com/#inbox"]).ok).toBe(true);
  });

  it("rejects malformed, external, mailto, and dangerous initial URLs", () => {
    for (const url of [
      "not a url",
      "http://mail.missiveapp.com/",
      "https://example.com/",
      "https://mail.missiveapp.com.evil.example/",
      "https://user@mail.missiveapp.com/",
      "https://mail.missiveapp.com:444/",
      "missive://evil.example/",
      "mailto:test@example.com",
      "file:///etc/passwd",
    ]) {
      expect(parseLaunchInvocation([url]).ok).toBe(false);
      expect(parseLaunchInvocation(["--hidden", url]).ok).toBe(false);
    }
    expect(parseLaunchInvocation(["--wat"]).ok).toBe(false);
    expect(parseLaunchInvocation([
      "https://mail.missiveapp.com/one",
      "https://mail.missiveapp.com/two",
    ]).ok).toBe(false);
  });
});
