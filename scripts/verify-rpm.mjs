import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { checkAsarEntries, readAsarEntries } from "./asar-inventory.mjs";
import {
  ASAR_PATH,
  DESKTOP_PATH,
  LAUNCHER_PATH,
  checkBuildIds,
  checkDependencies,
  checkDesktopEntry,
  checkLauncher,
  checkMetadata,
  checkModes,
  checkPackagedIcons,
  checkPaths,
  checkScriptlets,
  checkSourceIcons,
} from "./rpm-checks.mjs";

const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const rpmPath = path.join("dist", "package", `missive-linux-${version}-x86_64.rpm`);

function rpm(...args) {
  return execFileSync("rpm", ["-qp", ...args, rpmPath], { encoding: "utf8" }).trim();
}

function readSourceIcons() {
  return new Map(fs.readdirSync("build/icons")
    .map((filename) => /^(\d+)x\1\.png$/.exec(filename))
    .filter((match) => match !== null)
    .map(([filename, size]) => [Number(size), fs.readFileSync(path.join("build", "icons", filename))]));
}

function readPackagedFiles() {
  const format = "[%{FILENAMES}|%{FILEMODES:perms}|%{FILESIZES}|%{FILELINKTOS}\\n]";
  return new Map(rpm("--qf", format).split("\n").map((line) => {
    const [filename, mode, size, link] = line.split("|");
    return [filename, { mode, size: Number(size), link }];
  }));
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

async function checkExtractedFiles() {
  const desktop = await extractFile(DESKTOP_PATH);
  const problems = [
    ...checkLauncher(await extractFile(LAUNCHER_PATH), fs.readFileSync("build/missive-linux")),
    ...checkDesktopEntry(desktop.toString("utf8")),
  ];

  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "missive-linux-rpm-"));
  try {
    const desktopPath = path.join(temporaryDirectory, "missive-linux.desktop");
    fs.writeFileSync(desktopPath, desktop);
    execFileSync("desktop-file-validate", [desktopPath], { stdio: "inherit" });

    const asarPath = path.join(temporaryDirectory, "app.asar");
    fs.writeFileSync(asarPath, await extractFile(ASAR_PATH));
    problems.push(...checkAsarEntries(readAsarEntries(asarPath)));
  } finally {
    fs.rmSync(temporaryDirectory, { force: true, recursive: true });
  }
  return problems;
}

if (!fs.existsSync(rpmPath)) {
  throw new Error(`RPM not found: ${rpmPath}`);
}

const icons = readSourceIcons();
const files = readPackagedFiles();
const problems = [
  ...checkSourceIcons(icons),
  ...checkMetadata(rpm("--qf", "%{NAME}|%{VERSION}|%{ARCH}|%{LICENSE}|%{PACKAGER}|%{SUMMARY}"), version),
  ...checkPaths(files),
  ...checkModes(files),
  ...checkPackagedIcons(files, icons),
  ...checkBuildIds(files),
  ...checkDependencies(rpm("--requires").split("\n")),
  ...checkScriptlets(rpm("--scripts")),
];
// Extraction needs the files to be there, so report a broken inventory first.
if (problems.length === 0) problems.push(...await checkExtractedFiles());

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.info("RPM metadata and inventory verified.");
}
