import { parseInvocation, type InvocationResult } from "./invocation.js";
import { classifyUrl } from "./url-policy.js";

export function parseLaunchInvocation(args: readonly string[]): InvocationResult {
  const result = parseInvocation(args);
  if (!result.ok || !result.invocation.url) return result;

  if (classifyUrl(result.invocation.url).action !== "missive-internal") {
    return { ok: false, error: "launch URL must use the canonical Missive origin" };
  }

  return result;
}
