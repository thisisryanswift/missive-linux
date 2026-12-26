import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { listPackage } from "@electron/asar";

const packageJson = JSON.parse(fs.readFileSync("package.json", "utf8"));
const rpmPath = path.join(
  "dist",
  "package",
  `missive-linux-${packageJson.version}-x86_64.rpm`,
);
const appRoot = "/opt/Missive Linux Unofficial";
const iconSizes = fs.readdirSync("build/icons")
  .map((filename) => /^(\d+)x\1\.png$/.exec(filename))
  .filter((match) => match !== null)
  .map((match) => Number(match[1]))
  .sort((left, right) => left - right);
const requiredPaths = [
  `${appRoot}/missive-linux`,
  `${appRoot}/resources/app.asar`,
  "/usr/bin/missive-linux",
  "/usr/share/applications/missive-linux.desktop",
  ...iconSizes.map((size) => `/usr/share/icons/hicolor/${size}x${size}/apps/missive-linux.png`),
];
const requiredIconSizes = [16, 32, 48, 64, 128, 256, 512];
if (JSON.stringify(iconSizes) !== JSON.stringify(requiredIconSizes)) {
  throw new Error(`Unexpected committed icon sizes: ${iconSizes.join(", ")}`);
}
for (const size of iconSizes) {
  const icon = fs.readFileSync(`build/icons/${size}x${size}.png`);
  if (icon.toString("hex", 0, 8) !== "89504e470d0a1a0a") throw new Error(`Invalid PNG icon: ${size}x${size}`);
  if (icon.readUInt32BE(16) !== size || icon.readUInt32BE(20) !== size) {
    throw new Error(`Incorrect PNG dimensions: ${size}x${size}`);
  }
}

function rpm(...args) {
  return execFileSync("rpm", args, { encoding: "utf8" });
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function isBuildIdPath(packagedPath) {
  return /^\/usr\/lib\/\.build-id(?:\/[0-9a-f]{2}(?:\/[0-9a-f]{38})?)?$/.test(packagedPath);
}

function extractFile(filename) {
  return new Promise((resolve, reject) => {
    const rpm2cpio = spawn("rpm2cpio", [rpmPath], { stdio: ["ignore", "pipe", "pipe"] });
    const cpio = spawn("cpio", ["-i", "--quiet", "--to-stdout", `.${filename}`], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const output = [];
    const errors = [];
    let producerCode = null;
    let consumerCode = null;
    const finish = () => {
      if (producerCode === null || consumerCode === null) return;
      if (producerCode === 0 && consumerCode === 0) resolve(Buffer.concat(output));
      else reject(new Error(Buffer.concat(errors).toString("utf8")));
    };
    rpm2cpio.stdout.pipe(cpio.stdin);
    cpio.stdout.on("data", (chunk) => output.push(chunk));
    rpm2cpio.stderr.on("data", (chunk) => errors.push(chunk));
    cpio.stderr.on("data", (chunk) => errors.push(chunk));
    rpm2cpio.on("error", reject);
    cpio.on("error", reject);
    rpm2cpio.on("close", (code) => {
      producerCode = code;
      finish();
    });
    cpio.on("close", (code) => {
      consumerCode = code;
      finish();
    });
  });
}

if (!fs.existsSync(rpmPath)) {
  throw new Error(`RPM not found: ${rpmPath}`);
}

const metadata = rpm("-qp", "--qf", "%{NAME}|%{VERSION}|%{ARCH}|%{LICENSE}|%{PACKAGER}|%{SUMMARY}", rpmPath).trim();
const expectedMetadata = [
  "missive-linux",
  packageJson.version,
  "x86_64",
  "MIT",
  "Ryan Swift <thisisryanswift@users.noreply.github.com>",
  "Unofficial Missive wrapper",
].join("|");
if (metadata !== expectedMetadata) fail(`Unexpected RPM metadata: ${metadata}`);

const packagedPaths = rpm("-qpl", rpmPath).trim().split("\n");
for (const requiredPath of requiredPaths) {
  if (!packagedPaths.includes(requiredPath)) fail(`Missing RPM path: ${requiredPath}`);
}
for (const packagedPath of packagedPaths) {
  const allowed = packagedPath.startsWith(`${appRoot}/`)
    || packagedPath === "/usr/bin/missive-linux"
    || packagedPath === "/usr/share/applications/missive-linux.desktop"
    || isBuildIdPath(packagedPath)
    || iconSizes.some((size) => packagedPath === `/usr/share/icons/hicolor/${size}x${size}/apps/missive-linux.png`);
  if (!allowed) fail(`Unexpected system path found in RPM: ${packagedPath}`);
  if (/(?:^|\/)(?:src|tests|docs|coverage)(?:\/|$)/.test(packagedPath)) {
    fail(`Development content found in RPM: ${packagedPath}`);
  }
  if (/(?:README|CONTRIBUTING|SECURITY|\.env|\.log$|\.core$)/.test(packagedPath)) {
    fail(`Prohibited content found in RPM: ${packagedPath}`);
  }
}

const fileModes = new Map(
  rpm("-qp", "--qf", "[%{FILENAMES}|%{FILEMODES:perms}\\n]", rpmPath)
    .trim()
    .split("\n")
    .map((line) => line.split("|")),
);
const fileSizes = new Map(
  rpm("-qp", "--qf", "[%{FILENAMES}|%{FILESIZES}\\n]", rpmPath)
    .trim()
    .split("\n")
    .map((line) => {
      const [filename, size] = line.split("|");
      return [filename, Number(size)];
    }),
);
const fileLinks = new Map(
  rpm("-qp", "--qf", "[%{FILENAMES}|%{FILELINKTOS}\\n]", rpmPath)
    .trim()
    .split("\n")
    .map((line) => line.split("|")),
);
if (fileModes.get(`${appRoot}/missive-linux`) !== "-rwxr-xr-x") {
  fail("Packaged executable does not have mode 0755");
}
if (fileModes.get("/usr/bin/missive-linux") !== "-rwxr-xr-x") {
  fail("Packaged command-line launcher does not have mode 0755");
}
for (const asset of requiredPaths.slice(3)) {
  if (fileModes.get(asset) !== "-rw-r--r--") fail(`Packaged desktop asset has unexpected mode: ${asset}`);
}
for (const size of iconSizes) {
  const packagedIcon = `/usr/share/icons/hicolor/${size}x${size}/apps/missive-linux.png`;
  if (fileSizes.get(packagedIcon) !== fs.statSync(`build/icons/${size}x${size}.png`).size) {
    fail(`Packaged icon size does not match its source: ${size}x${size}`);
  }
}
for (const buildIdPath of packagedPaths.filter(isBuildIdPath)) {
  const mode = fileModes.get(buildIdPath) ?? "";
  if (buildIdPath.split("/").length < 6) {
    if (!mode.startsWith("d")) fail(`RPM build-id container is not a directory: ${buildIdPath}`);
  } else {
    const target = fileLinks.get(buildIdPath) ?? "";
    if (!mode.startsWith("l") || !target.includes("/opt/Missive Linux Unofficial/")) {
      fail(`RPM build-id link has an unexpected target: ${buildIdPath}`);
    }
  }
}

const dependencies = [...new Set(rpm("-qp", "--requires", rpmPath)
  .trim()
  .split("\n")
  .filter((dependency) => !dependency.startsWith("rpmlib(")))]
  .sort();
const expectedDependencies = [
  "(libXtst or libXtst6)",
  "(libuuid or libuuid1)",
  "/bin/sh",
  "at-spi2-core",
  "gtk3",
  "libXScrnSaver",
  "libnotify",
  "nss",
  "xdg-utils",
].sort();
if (JSON.stringify(dependencies) !== JSON.stringify(expectedDependencies)) {
  fail(`Unexpected RPM dependencies: ${dependencies.join(", ")}`);
}

const scriptlets = rpm("-qp", "--scripts", rpmPath);
const executableScriptlets = scriptlets
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");
if (!scriptlets.includes("Refusing to replace unmanaged launcher") || !scriptlets.includes("${1:-0}")) {
  fail("RPM scriptlets do not protect launcher collisions and package upgrades");
}
if (/update-alternatives|ln -sf|rm -f ['"]?\/usr\/bin\/missive-linux/.test(executableScriptlets)) {
  fail("RPM scriptlets unsafely mutate the package-owned launcher");
}
if (/\b(?:curl|wget)\b|https?:\/\//.test(executableScriptlets)) {
  fail("RPM scriptlets unexpectedly access the network");
}
if (/\.config\/missive-linux|kwinrulesrc/.test(scriptlets)) {
  fail("RPM scriptlets unexpectedly modify user state");
}

const launcher = await extractFile("/usr/bin/missive-linux");
if (!launcher.equals(fs.readFileSync("build/missive-linux"))) {
  fail("Packaged command-line launcher differs from its reviewed source");
}

const desktop = (await extractFile("/usr/share/applications/missive-linux.desktop")).toString("utf8");
const expectedDesktopEntries = [
  "Name=Missive Desktop for Linux (Unofficial)",
  `Exec=\"${appRoot}/missive-linux\" %U`,
  "Terminal=false",
  "Type=Application",
  "Icon=missive-linux",
  "StartupWMClass=missive-linux",
  "GenericName=Unofficial Missive wrapper",
  "Comment=Unofficial Linux desktop wrapper for the Missive web application",
  "Categories=Network;Email;Chat;",
  "StartupNotify=true",
  "MimeType=x-scheme-handler/missive;",
  "X-GNOME-UsesNotifications=true",
];
for (const entry of expectedDesktopEntries) {
  if (!desktop.split("\n").includes(entry)) fail(`Desktop entry is missing: ${entry}`);
}

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "missive-linux-rpm-"));
const desktopPath = path.join(temporaryDirectory, "missive-linux.desktop");
const asarPath = path.join(temporaryDirectory, "app.asar");
try {
  fs.writeFileSync(desktopPath, desktop);
  execFileSync("desktop-file-validate", [desktopPath], { stdio: "inherit" });
  fs.writeFileSync(asarPath, await extractFile(`${appRoot}/resources/app.asar`));
  const asarContents = listPackage(asarPath, {}).sort();
  const requiredAsarContents = [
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
  const missingAsarContents = requiredAsarContents.filter((entry) => !asarContents.includes(entry));
  const unexpectedAsarContents = asarContents.filter((entry) => (
    !requiredAsarContents.includes(entry)
    && !entry.startsWith("/node_modules/electron-log/")
  ));
  if (missingAsarContents.length > 0 || unexpectedAsarContents.length > 0) {
    fail(`Unexpected RPM ASAR inventory: missing=${missingAsarContents.join(",")} unexpected=${unexpectedAsarContents.join(",")}`);
  }
} finally {
  fs.rmSync(temporaryDirectory, { force: true, recursive: true });
}

if (!process.exitCode) console.info("RPM metadata and inventory verified.");
