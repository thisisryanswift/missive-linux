import { listPackage } from "@electron/asar";

/** Everything the packaged application must contain, and all it may contain besides electron-log. */
export const REQUIRED_ASAR_ENTRIES = [
  "/LICENSE",
  "/assets",
  "/assets/missive-linux.png",
  "/assets/missive-linux.svg",
  "/dist",
  "/dist/context-menu.js",
  "/dist/diagnostics.js",
  "/dist/download-policy.js",
  "/dist/invocation.js",
  "/dist/launch-policy.js",
  "/dist/log-files.js",
  "/dist/main.js",
  "/dist/navigation-handlers.js",
  "/dist/permission-policy.js",
  "/dist/url-policy.js",
  "/dist/window-controller.js",
  "/node_modules",
  "/node_modules/electron-log",
  "/package.json",
];

export function readAsarEntries(archive) {
  return listPackage(archive, {});
}

/** Returns one message per missing or unexpected entry. */
export function checkAsarEntries(entries) {
  const missing = REQUIRED_ASAR_ENTRIES.filter((entry) => !entries.includes(entry));
  const unexpected = entries.filter((entry) => (
    !REQUIRED_ASAR_ENTRIES.includes(entry)
    && !entry.startsWith("/node_modules/electron-log/")
  )).sort();
  return [
    ...missing.map((entry) => `Missing packaged application content: ${entry}`),
    ...unexpected.map((entry) => `Unexpected packaged application content: ${entry}`),
  ];
}
