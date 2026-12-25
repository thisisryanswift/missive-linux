import path from "node:path";

const MISSIVE_ORIGIN = "https://mail.missiveapp.com";
const MAX_FILENAME_BYTES = 200;
const MAX_EXTENSION_BYTES = 32;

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

function limitBytes(value: string, maximum: number): string {
  let limited = "";
  let bytes = 0;
  for (const character of value) {
    bytes += Buffer.byteLength(character);
    if (bytes > maximum) break;
    limited += character;
  }
  return limited;
}

export function sanitizeSuggestedFilename(value: string): string {
  const basename = value
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    ?.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gi, "")
    .trim();

  if (!basename || basename === "." || basename === "..") return "download";
  if (Buffer.byteLength(basename) <= MAX_FILENAME_BYTES) return basename;

  const extension = path.extname(basename);
  const extensionBytes = Buffer.byteLength(extension);
  if (extensionBytes > MAX_EXTENSION_BYTES) return limitBytes(basename, MAX_FILENAME_BYTES);
  const stem = basename.slice(0, basename.length - extension.length);
  return limitBytes(stem, MAX_FILENAME_BYTES - extensionBytes) + extension;
}
import { classifyUrl } from "./url-policy.js";
