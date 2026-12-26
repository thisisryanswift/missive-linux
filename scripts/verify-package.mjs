import path from "node:path";
import { listPackage } from "@electron/asar";

const archive = path.join(
  "dist",
  "package",
  "linux-unpacked",
  "resources",
  "app.asar",
);
const required = [
  "/LICENSE",
  "/assets",
  "/assets/missive-linux.png",
  "/assets/missive-linux.svg",
  "/dist",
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
const actual = listPackage(archive, {}).sort();
const missing = required.filter((entry) => !actual.includes(entry));
const unexpected = actual.filter((entry) => (
  !required.includes(entry)
  && !entry.startsWith("/node_modules/electron-log/")
));

if (missing.length > 0 || unexpected.length > 0) {
  if (missing.length > 0) {
    console.error("Missing packaged application contents:");
    console.error(missing.join("\n"));
  }
  if (unexpected.length > 0) {
    console.error("Unexpected packaged application contents:");
    console.error(unexpected.join("\n"));
  }
  process.exitCode = 1;
} else {
  console.info("Packaged application inventory verified.");
}
