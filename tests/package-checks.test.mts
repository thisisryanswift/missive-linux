import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { REQUIRED_ASAR_ENTRIES, checkAsarEntries } from "../scripts/asar-inventory.mjs";
import {
  APP_ROOT,
  ASAR_PATH,
  DESKTOP_PATH,
  ICON_SIZES,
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
  iconPath,
} from "../scripts/rpm-checks.mjs";

type PackagedFile = { mode: string; size: number; link: string };

const BUILD_ID = `/usr/lib/.build-id/ab/${"c".repeat(38)}`;

function icon(size: number): Buffer {
  const png = Buffer.alloc(24 + size);
  png.write("89504e470d0a1a0a", "hex");
  png.writeUInt32BE(size, 16);
  png.writeUInt32BE(size, 20);
  return png;
}

function icons(): Map<number, Buffer> {
  return new Map(ICON_SIZES.map((size) => [size, icon(size)]));
}

function files(changes: Record<string, Partial<PackagedFile> | null> = {}): Map<string, PackagedFile> {
  const result = new Map<string, PackagedFile>([
    [`${APP_ROOT}/missive-linux`, { mode: "-rwxr-xr-x", size: 1, link: "" }],
    [ASAR_PATH, { mode: "-rw-r--r--", size: 1, link: "" }],
    [LAUNCHER_PATH, { mode: "-rwxr-xr-x", size: 1, link: "" }],
    [DESKTOP_PATH, { mode: "-rw-r--r--", size: 1, link: "" }],
    ...ICON_SIZES.map((size): [string, PackagedFile] => (
      [iconPath(size), { mode: "-rw-r--r--", size: icon(size).length, link: "" }]
    )),
    ["/usr/lib/.build-id", { mode: "drwxr-xr-x", size: 0, link: "" }],
    ["/usr/lib/.build-id/ab", { mode: "drwxr-xr-x", size: 0, link: "" }],
    [BUILD_ID, { mode: "lrwxrwxrwx", size: 1, link: `../../../..${APP_ROOT}/missive-linux` }],
  ]);
  for (const [name, change] of Object.entries(changes)) {
    if (change) result.set(name, { mode: "-rw-r--r--", size: 1, link: "", ...result.get(name), ...change });
    else result.delete(name);
  }
  return result;
}

describe("ASAR inventory", () => {
  it("accepts the required entries plus electron-log's own files", () => {
    expect(checkAsarEntries([...REQUIRED_ASAR_ENTRIES, "/node_modules/electron-log/package.json"])).toEqual([]);
  });

  it("reports missing and unexpected entries", () => {
    const entries = REQUIRED_ASAR_ENTRIES.filter((entry) => entry !== "/LICENSE");
    expect(checkAsarEntries([...entries, "/tests", "/node_modules/electron-log-evil"])).toEqual([
      "Missing packaged application content: /LICENSE",
      "Unexpected packaged application content: /node_modules/electron-log-evil",
      "Unexpected packaged application content: /tests",
    ]);
  });

  it("lists every source module", () => {
    const modules = fs.readdirSync("src").map((name) => `/dist/${name.replace(/\.ts$/, ".js")}`).sort();
    expect(REQUIRED_ASAR_ENTRIES.filter((entry) => entry.startsWith("/dist/"))).toEqual(modules);
  });
});

describe("RPM file checks", () => {
  it("accepts a well-formed package", () => {
    expect([
      ...checkPaths(files()),
      ...checkModes(files()),
      ...checkBuildIds(files()),
      ...checkPackagedIcons(files(), icons()),
    ]).toEqual([]);
  });

  it("reports missing, unexpected, development, and prohibited paths", () => {
    expect(checkPaths(files({ [LAUNCHER_PATH]: null }))).toEqual([`Missing RPM path: ${LAUNCHER_PATH}`]);
    expect(checkPaths(files({ "/etc/cron.d/missive": {} }))).toEqual([
      "Unexpected system path found in RPM: /etc/cron.d/missive",
    ]);
    expect(checkPaths(files({ [`${APP_ROOT}/tests/a.js`]: {} }))).toEqual([
      `Development content found in RPM: ${APP_ROOT}/tests/a.js`,
    ]);
    expect(checkPaths(files({ [`${APP_ROOT}/.env`]: {} }))).toEqual([
      `Prohibited content found in RPM: ${APP_ROOT}/.env`,
    ]);
  });

  it("reports wrong modes, including setuid and missing files", () => {
    expect(checkModes(files({ [`${APP_ROOT}/missive-linux`]: { mode: "-rwsr-xr-x" } }))).toHaveLength(1);
    expect(checkModes(files({ [LAUNCHER_PATH]: { mode: "-rwxrwxrwx" } }))).toHaveLength(1);
    expect(checkModes(files({ [DESKTOP_PATH]: { mode: "-rwxr-xr-x" } }))).toHaveLength(1);
    expect(checkModes(files({ [iconPath(16)]: null }))).toHaveLength(1);
  });

  it("reports build-id links that leave the application", () => {
    expect(checkBuildIds(files({ [BUILD_ID]: { link: "/usr/bin/sh" } }))).toHaveLength(1);
    expect(checkBuildIds(files({ [BUILD_ID]: { mode: "-rw-r--r--" } }))).toHaveLength(1);
    expect(checkBuildIds(files({ "/usr/lib/.build-id/ab": { mode: "-rw-r--r--" } }))).toHaveLength(1);
  });

  it("reports missing, malformed, and mismatched icons", () => {
    expect(checkSourceIcons(icons())).toEqual([]);
    const missing = icons();
    missing.delete(512);
    expect(checkSourceIcons(missing)).toEqual(["Unexpected committed icon sizes: 16, 32, 48, 64, 128, 256"]);
    expect(checkSourceIcons(icons().set(32, Buffer.alloc(24)))).toEqual(["Invalid PNG icon: 32x32"]);
    expect(checkSourceIcons(icons().set(32, icon(48)))).toEqual(["Incorrect PNG dimensions: 32x32"]);
    expect(checkPackagedIcons(files({ [iconPath(64)]: { size: 1 } }), icons())).toEqual([
      "Packaged icon size does not match its source: 64x64",
    ]);
  });
});

describe("RPM header checks", () => {
  const metadata = "missive-linux|1.2.3|x86_64|MIT|Ryan Swift <thisisryanswift@users.noreply.github.com>|Unofficial Missive wrapper";
  const dependencies = [
    "(libXtst or libXtst6)", "(libuuid or libuuid1)", "/bin/sh", "/bin/sh", "at-spi2-core", "gtk3",
    "libXScrnSaver", "libnotify", "nss", "rpmlib(CompressedFileNames) <= 3.0.4-1", "xdg-utils",
  ];

  it("requires exact metadata", () => {
    expect(checkMetadata(metadata, "1.2.3")).toEqual([]);
    expect(checkMetadata(metadata, "1.2.4")).toHaveLength(1);
  });

  it("requires exact dependencies, ignoring order, repeats, and rpmlib features", () => {
    expect(checkDependencies(dependencies.toReversed())).toEqual([]);
    expect(checkDependencies([...dependencies, "sudo"])).toHaveLength(1);
    expect(checkDependencies(dependencies.filter((name) => name !== "nss"))).toHaveLength(1);
  });
});

describe("RPM scriptlet checks", () => {
  const source = ["before-install", "after-install", "after-remove"]
    .map((name) => fs.readFileSync(`build/${name}.sh`, "utf8"))
    .join("\n");

  it("accepts the committed scriptlets and ignores comments", () => {
    expect(checkScriptlets(source)).toEqual([]);
    expect(checkScriptlets(`${source}\n  # curl https://example.com/`)).toEqual([]);
  });

  it("reports missing safeguards and unsafe commands", () => {
    expect(checkScriptlets("exit 0")).toEqual([
      "RPM scriptlets do not protect launcher collisions and package upgrades",
    ]);
    expect(checkScriptlets(`${source}\nrm -f /usr/bin/missive-linux`)).toEqual([
      "RPM scriptlets unsafely mutate the package-owned launcher",
    ]);
    expect(checkScriptlets(`${source}\nwget example.com`)).toEqual([
      "RPM scriptlets unexpectedly access the network",
    ]);
    expect(checkScriptlets(`${source}\nrm -r ~/.config/missive-linux`)).toEqual([
      "RPM scriptlets unexpectedly modify user state",
    ]);
  });
});

describe("RPM content checks", () => {
  it("requires the reviewed launcher byte for byte", () => {
    expect(checkLauncher(Buffer.from("a"), Buffer.from("a"))).toEqual([]);
    expect(checkLauncher(Buffer.from("a"), Buffer.from("a\n"))).toHaveLength(1);
  });

  it("requires whole desktop-entry lines", () => {
    const desktop = fs.readFileSync("packaging/missive-linux.desktop", "utf8");
    expect(checkDesktopEntry(desktop)).toEqual([]);
    expect(checkDesktopEntry(desktop.replace("Terminal=false", "Terminal=falsey"))).toEqual([
      "Desktop entry is missing: Terminal=false",
    ]);
  });
});
