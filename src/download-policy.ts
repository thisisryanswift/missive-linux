const MISSIVE_ORIGIN = "https://mail.missiveapp.com";

export function isTrustedDownloadSource(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.origin === MISSIVE_ORIGIN && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

export function isAllowedDownloadUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol === "blob:") return url.origin === MISSIVE_ORIGIN;
    const decision = classifyUrl(raw);
    return decision.action === "missive-internal" || decision.action === "attachment-external";
  } catch {
    return false;
  }
}

export function shouldAllowDownload(
  sourceUrl: string | undefined,
  urlChain: readonly string[],
  hasUserGesture: boolean,
): boolean {
  return Boolean(
    sourceUrl
    && hasUserGesture
    && isTrustedDownloadSource(sourceUrl)
    && urlChain.length > 0
    && urlChain.every(isAllowedDownloadUrl),
  );
}

export function sanitizeSuggestedFilename(value: string): string {
  const basename = value
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    ?.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gi, "")
    .trim();

  if (!basename || basename === "." || basename === "..") return "download";

  let limited = "";
  let bytes = 0;
  for (const character of basename) {
    const characterBytes = Buffer.byteLength(character);
    if (bytes + characterBytes > 200) break;
    limited += character;
    bytes += characterBytes;
  }
  return limited || "download";
}
import { classifyUrl } from "./url-policy.js";
