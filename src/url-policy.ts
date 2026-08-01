const MISSIVE_HOST = "mail.missiveapp.com";
const ATTACHMENT_HOST = /^attachments-[0-9]+\.missiveapp\.com$/;

export type UrlDecision =
  | { action: "missive-internal"; url: string }
  | { action: "attachment-external"; url: string }
  | { action: "ordinary-external"; url: string }
  | { action: "deny"; reason: string };

function hasUnsafeAuthority(url: URL): boolean {
  return url.username !== "" || url.password !== "" || url.port !== "";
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
    const converted = `https://${MISSIVE_HOST}${url.pathname}${url.search}${url.hash}`;
    return { action: "missive-internal", url: converted };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { action: "deny", reason: "unsupported URL scheme" };
  }

  if (hasUnsafeAuthority(url)) {
    return { action: "deny", reason: "credentials or explicit ports are not allowed" };
  }

  if (url.protocol === "https:" && url.hostname === MISSIVE_HOST) {
    return { action: "missive-internal", url: url.toString() };
  }

  if (url.protocol === "https:" && ATTACHMENT_HOST.test(url.hostname)) {
    return { action: "attachment-external", url: url.toString() };
  }

  return { action: "ordinary-external", url: url.toString() };
}
