import path from "node:path";
import { listPackage } from "@electron/asar";

const archive = path.join(
  "dist",
  "package",
  "Missive Desktop for Linux (Unofficial)-linux-x64",
  "resources",
  "app.asar",
);
const expected = [
  "/LICENSE",
  "/assets",
  "/assets/missive-linux.png",
  "/assets/missive-linux.svg",
  "/dist",
  "/dist/download-policy.js",
  "/dist/invocation.js",
  "/dist/launch-policy.js",
  "/dist/main.js",
  "/dist/navigation-handlers.js",
  "/dist/permission-policy.js",
  "/dist/url-policy.js",
  "/package.json",
];
const actual = listPackage(archive, {}).sort();

if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  console.error("Unexpected packaged application contents:");
  console.error(actual.join("\n"));
  process.exitCode = 1;
} else {
  console.info("Packaged application inventory verified.");
}
