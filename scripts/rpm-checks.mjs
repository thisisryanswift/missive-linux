// Pure checks over facts read from an RPM. Each returns a list of problems, empty when it passes.

export const APP_ROOT = "/opt/Missive Linux Unofficial";
export const LAUNCHER_PATH = "/usr/bin/missive-linux";
export const DESKTOP_PATH = "/usr/share/applications/missive-linux.desktop";
export const ASAR_PATH = `${APP_ROOT}/resources/app.asar`;
export const ICON_SIZES = [16, 32, 48, 64, 128, 256, 512];

const EXECUTABLE_PATH = `${APP_ROOT}/missive-linux`;
const PNG_SIGNATURE = "89504e470d0a1a0a";
const BUILD_ID_PATH = /^\/usr\/lib\/\.build-id(?:\/[0-9a-f]{2}(?:\/[0-9a-f]{38})?)?$/;
const EXPECTED_DEPENDENCIES = [
  "(libXtst or libXtst6)",
  "(libuuid or libuuid1)",
  "/bin/sh",
  "at-spi2-core",
  "gtk3",
  "libXScrnSaver",
  "libnotify",
  "nss",
  "xdg-utils",
];
const EXPECTED_DESKTOP_ENTRIES = [
  "Name=Missive Desktop for Linux (Unofficial)",
  `Exec="${EXECUTABLE_PATH}" %U`,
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

export function iconPath(size) {
  return `/usr/share/icons/hicolor/${size}x${size}/apps/missive-linux.png`;
}

const DESKTOP_ASSETS = [DESKTOP_PATH, ...ICON_SIZES.map(iconPath)];
const REQUIRED_PATHS = [EXECUTABLE_PATH, ASAR_PATH, LAUNCHER_PATH, ...DESKTOP_ASSETS];

/** @param icons Map of icon size to the committed PNG's bytes. */
export function checkSourceIcons(icons) {
  const sizes = [...icons.keys()].sort((left, right) => left - right);
  if (sizes.join() !== ICON_SIZES.join()) return [`Unexpected committed icon sizes: ${sizes.join(", ")}`];
  return sizes.flatMap((size) => {
    const icon = icons.get(size);
    if (icon.toString("hex", 0, 8) !== PNG_SIGNATURE) return [`Invalid PNG icon: ${size}x${size}`];
    if (icon.length < 24 || icon.readUInt32BE(16) !== size || icon.readUInt32BE(20) !== size) {
      return [`Incorrect PNG dimensions: ${size}x${size}`];
    }
    return [];
  });
}

export function checkMetadata(metadata, version) {
  const expected = [
    "missive-linux",
    version,
    "x86_64",
    "MIT",
    "Ryan Swift <thisisryanswift@users.noreply.github.com>",
    "Unofficial Missive wrapper",
  ].join("|");
  return metadata === expected ? [] : [`Unexpected RPM metadata: ${metadata}`];
}

/** @param files Map of packaged path to { mode, size, link }. */
export function checkPaths(files) {
  const problems = REQUIRED_PATHS
    .filter((required) => !files.has(required))
    .map((required) => `Missing RPM path: ${required}`);
  for (const packaged of files.keys()) {
    const allowed = packaged.startsWith(`${APP_ROOT}/`)
      || REQUIRED_PATHS.includes(packaged)
      || BUILD_ID_PATH.test(packaged);
    if (!allowed) problems.push(`Unexpected system path found in RPM: ${packaged}`);
    if (/(?:^|\/)(?:src|tests|docs|coverage)(?:\/|$)/.test(packaged)) {
      problems.push(`Development content found in RPM: ${packaged}`);
    }
    if (/(?:README|CONTRIBUTING|SECURITY|\.env|\.log$|\.core$)/.test(packaged)) {
      problems.push(`Prohibited content found in RPM: ${packaged}`);
    }
  }
  return problems;
}

export function checkModes(files) {
  const problems = [];
  if (files.get(EXECUTABLE_PATH)?.mode !== "-rwxr-xr-x") {
    problems.push("Packaged executable does not have mode 0755");
  }
  if (files.get(LAUNCHER_PATH)?.mode !== "-rwxr-xr-x") {
    problems.push("Packaged command-line launcher does not have mode 0755");
  }
  for (const asset of DESKTOP_ASSETS) {
    if (files.get(asset)?.mode !== "-rw-r--r--") {
      problems.push(`Packaged desktop asset has unexpected mode: ${asset}`);
    }
  }
  return problems;
}

export function checkPackagedIcons(files, icons) {
  return [...icons]
    .filter(([size, icon]) => files.get(iconPath(size))?.size !== icon.length)
    .map(([size]) => `Packaged icon size does not match its source: ${size}x${size}`);
}

export function checkBuildIds(files) {
  const problems = [];
  for (const [packaged, { mode, link }] of files) {
    if (!BUILD_ID_PATH.test(packaged)) continue;
    if (packaged.split("/").length < 6) {
      if (!mode.startsWith("d")) problems.push(`RPM build-id container is not a directory: ${packaged}`);
    } else if (!mode.startsWith("l") || !link.includes(`${APP_ROOT}/`)) {
      problems.push(`RPM build-id link has an unexpected target: ${packaged}`);
    }
  }
  return problems;
}

export function checkDependencies(requires) {
  const actual = [...new Set(requires.filter((name) => !name.startsWith("rpmlib(")))].sort();
  const expected = EXPECTED_DEPENDENCIES.toSorted();
  return JSON.stringify(actual) === JSON.stringify(expected)
    ? []
    : [`Unexpected RPM dependencies: ${actual.join(", ")}`];
}

export function checkScriptlets(scriptlets) {
  const problems = [];
  const executable = scriptlets
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  if (!scriptlets.includes("Refusing to replace unmanaged launcher") || !scriptlets.includes("${1:-0}")) {
    problems.push("RPM scriptlets do not protect launcher collisions and package upgrades");
  }
  if (/update-alternatives|ln -sf|rm -f ['"]?\/usr\/bin\/missive-linux/.test(executable)) {
    problems.push("RPM scriptlets unsafely mutate the package-owned launcher");
  }
  if (/\b(?:curl|wget)\b|https?:\/\//.test(executable)) {
    problems.push("RPM scriptlets unexpectedly access the network");
  }
  if (/\.config\/missive-linux|kwinrulesrc/.test(scriptlets)) {
    problems.push("RPM scriptlets unexpectedly modify user state");
  }
  return problems;
}

export function checkLauncher(packaged, source) {
  return packaged.equals(source) ? [] : ["Packaged command-line launcher differs from its reviewed source"];
}

export function checkDesktopEntry(desktop) {
  const lines = desktop.split("\n");
  return EXPECTED_DESKTOP_ENTRIES
    .filter((entry) => !lines.includes(entry))
    .map((entry) => `Desktop entry is missing: ${entry}`);
}
