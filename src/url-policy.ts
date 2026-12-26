const MISSIVE_HOST = "mail.missiveapp.com";
const MISSIVE_ORIGIN = `https://${MISSIVE_HOST}`;
const ATTACHMENT_HOST = /^attachments-[0-9]+\.missiveapp\.com$/;

export const MISSIVE_URL = `${MISSIVE_ORIGIN}/`;

export type UrlDecision =
  | { action: "missive-internal"; url: string }
  | { action: "attachment-external"; url: string }
  | { action: "ordinary-external"; url: string }
  | { action: "deny"; reason: string };

function hasUnsafeAuthority(url: URL): boolean {
  return url.username !== "" || url.password !== "" || url.port !== "";
}

/**
 * Whether content at this URL runs as the exact Missive origin, which is what
 * grants it permissions and downloads. Includes blob: URLs that Missive created.
 */
export function isMissiveOrigin(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.origin === MISSIVE_ORIGIN && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

export function classifyUrl(raw: string): UrlDecision {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { action: "deny", reason: "malformed URL" };
  }

  if (url.protocol === "missive:") {
    if (url.hostname.toLowerCase() !== MISSIVE_HOST || hasUnsafeAuthority(url)) {
      return { action: "deny", reason: "invalid Missive deep link" };
    }
    const converted = `${MISSIVE_ORIGIN}${url.pathname}${url.search}${url.hash}`;
    return { action: "missive-internal", url: converted };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { action: "deny", reason: "unsupported URL scheme" };
  }

  if (hasUnsafeAuthority(url)) {
    return { action: "deny", reason: "credentials or explicit ports are not allowed" };
  }

  if (url.origin === MISSIVE_ORIGIN) {
    return { action: "missive-internal", url: url.toString() };
  }

  if (url.protocol === "https:" && ATTACHMENT_HOST.test(url.hostname)) {
    return { action: "attachment-external", url: url.toString() };
  }

  return { action: "ordinary-external", url: url.toString() };
}
