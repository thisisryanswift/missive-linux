import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DIAGNOSTIC_EVENTS,
  initializeDiagnostics,
  normalizeChildProcessType,
  normalizeRendererReason,
} from "../src/diagnostics.js";

// The real module loads the electron package, which downloads its binary on first use.
vi.mock("electron-log/main", () => ({ default: {} }));

function fakeBackend() {
  const messages: string[] = [];
  type Message = { data: unknown[] };
  const transport = () => Object.assign((_message: Message) => {}, { level: "info" as string | false });
  const consoleTransport = Object.assign(transport(), {
    writeFn: (_message: Message) => {},
  });
  const backend = {
    processInternalErrorFn: (_error: unknown) => {},
    transports: {
      console: consoleTransport,
      file: transport(),
      ipc: transport(),
      remote: transport(),
    },
    info: (_message: string) => {},
  };
  backend.info = (message: string) => {
    messages.push(message);
    for (const candidate of Object.values(backend.transports)) {
      if (typeof candidate !== "function" || candidate.level === false) continue;
      try {
        candidate({ data: [message] });
      } catch (error) {
        backend.processInternalErrorFn(error);
      }
    }
  };
  return { messages, backend };
}

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "missive-linux-diagnostics-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { force: true, recursive: true });
  }
});

describe("initializeDiagnostics", () => {
  it("writes only a typed event with sanitized runtime versions", () => {
    const { backend, messages } = fakeBackend();
    const logs = path.join(temporaryDirectory(), "logs");
    const diagnostics = initializeDiagnostics(logs, backend);

    diagnostics.record("app_start", {
      app_version: "https://canary.example/private?token=secret", // pragma: allowlist secret
      electron_version: "43.1.0",
      chromium_version: "canary/message text",
      platform: "linux",
      kernel: "7.0.13-200.fc44.x86_64",
      architecture: "x64",
    });

    expect(messages).toHaveLength(1);
    const record = JSON.parse(messages[0] ?? "") as Record<string, unknown>;
    expect(record).toMatchObject({
      event: "app_start",
      app_version: "unknown",
      electron_version: "43.1.0",
      chromium_version: "unknown",
      platform: "linux",
      kernel: "7.0.13-200.fc44.x86_64",
      architecture: "x64",
    });
    expect(messages[0]).not.toContain("canary");
    expect(messages[0]).not.toContain("secret");
  });

  it("rejects unknown fields and event names at runtime", () => {
    const { backend, messages } = fakeBackend();
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), backend);
    const unsafeRecord = diagnostics.record as (event: string, fields: unknown) => void;

    unsafeRecord("window", { action: "show", token: "canary-secret" });
    unsafeRecord("arbitrary", { message: "canary-secret" });

    expect(messages).toEqual([]);
  });

  it("serializes every approved event shape and maps arbitrary enums to unknown", () => {
    const { backend, messages } = fakeBackend();
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), backend);
    const record = diagnostics.record as (event: string, fields: unknown) => void;
    const events: Array<[string, unknown]> = [
      ["app_stop", { reason: "quit" }],
      ["launch", { mode: "hidden", packaged: true }],
      ["second_instance", { action: "show" }],
      ["window", { action: "hide" }],
      ["navigation", { kind: "attachment-external", outcome: "opened" }],
      ["load_failure", { error_code: -105, kind: "internal" }],
      ["renderer_status", { status: "gone", reason: "crashed", exit_code: 9 }],
      ["child_process_gone", { type: "gpu", reason: "oom", exit_code: 1 }],
      ["download", { outcome: "completed" }],
      ["main_failure", { source: "https://canary.example/private" }],
    ];

    for (const [event, fields] of events) record(event, fields);

    expect(messages.map((message) => JSON.parse(message).event)).toEqual(events.map(([event]) => event));
    expect(JSON.parse(messages.at(-1) ?? "")).toMatchObject({
      event: "main_failure",
      source: "unknown",
    });
    expect(messages.join("\n")).not.toContain("canary");
  });

  it("never logs arbitrary text through any field of any event", () => {
    const { backend, messages } = fakeBackend();
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), backend);
    const record = diagnostics.record as (event: string, fields: unknown) => void;
    const canaries = ["https://canary.example/?q=1", "canary subject", { toString: () => "canary" }, ["canary"]];

    for (const [event, schema] of Object.entries(DIAGNOSTIC_EVENTS)) {
      const valid = Object.fromEntries(Object.entries(schema).map(([name, field]) => (
        [name, [1, true, "unknown"].find((value) => field.sanitize(value) === value)]
      )));
      messages.length = 0;
      record(event, valid);
      expect(messages, event).toHaveLength(1);

      for (const name of Object.keys(schema)) {
        for (const canary of canaries) record(event, { ...valid, [name]: canary });
      }
      record(event, { ...valid, extra: "canary" });
      expect(messages.join("\n"), event).not.toContain("canary");
    }
  });

  it("requires every required field and drops invalid optional ones", () => {
    const { backend, messages } = fakeBackend();
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), backend);
    const record = diagnostics.record as (event: string, fields: unknown) => void;

    record("navigation", { kind: "internal" });
    record("launch", { mode: "hidden", packaged: "yes" });
    record("load_failure", { error_code: 1.5, kind: "internal" });
    record("constructor", {});
    record("window", null);
    expect(messages).toEqual([]);

    record("renderer_status", { status: "responsive" });
    record("renderer_status", { status: "gone", reason: "canary", exit_code: "canary" });
    expect(messages.map((message) => {
      const { timestamp: _timestamp, ...fields } = JSON.parse(message) as Record<string, unknown>;
      return fields;
    })).toEqual([
      { event: "renderer_status", status: "responsive" },
      { event: "renderer_status", status: "gone", reason: "unknown" },
    ]);
  });

  it("derives event types from the schema", () => {
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), fakeBackend().backend);
    diagnostics.record("renderer_status", { status: "gone" });
    // @ts-expect-error unlisted value
    diagnostics.record("window", { action: "explode" });
    // @ts-expect-error missing required field
    diagnostics.record("navigation", { kind: "internal" });
    // @ts-expect-error unlisted field
    diagnostics.record("window", { action: "show", title: "text" });
  });

  it("maps undocumented process values to unknown", () => {
    expect(normalizeRendererReason("crashed")).toBe("crashed");
    expect(normalizeRendererReason("memory-eviction")).toBe("memory-eviction");
    expect(normalizeRendererReason("https://canary.example/")).toBe("unknown");
    expect(normalizeChildProcessType("GPU")).toBe("gpu");
    expect(normalizeChildProcessType("private helper")).toBe("unknown");
  });

  it("creates private files, rotates before the size limit, and removes stale archives", () => {
    const { backend } = fakeBackend();
    const logs = path.join(temporaryDirectory(), "logs");
    fs.mkdirSync(logs);
    fs.writeFileSync(path.join(logs, "main.log"), "x".repeat(1_048_500), { mode: 0o666 });
    fs.writeFileSync(path.join(logs, "main.old.log"), "old", { mode: 0o666 });
    fs.writeFileSync(path.join(logs, "main.log.1"), "stale");

    const diagnostics = initializeDiagnostics(logs, backend);
    diagnostics.record("window", { action: "show" });

    expect(fs.statSync(logs).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(logs, "main.log")).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(logs, "main.old.log")).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(logs, "main.log.1"))).toBe(false);
    expect(fs.statSync(path.join(logs, "main.log")).size).toBeLessThanOrEqual(1_048_576);
    expect(fs.statSync(path.join(logs, "main.old.log")).size).toBeLessThanOrEqual(1_048_576);
    expect(fs.readFileSync(path.join(logs, "main.log"), "utf8")).toContain('"event":"window"');
  });

  it("bounds oversized files during initialization", () => {
    const { backend } = fakeBackend();
    const logs = path.join(temporaryDirectory(), "logs");
    fs.mkdirSync(logs);
    fs.writeFileSync(path.join(logs, "main.log"), "x".repeat(1_048_600));
    fs.writeFileSync(path.join(logs, "main.old.log"), "x".repeat(1_048_600));

    initializeDiagnostics(logs, backend);

    expect(fs.statSync(path.join(logs, "main.log")).size).toBe(1_048_576);
    expect(fs.statSync(path.join(logs, "main.old.log")).size).toBe(1_048_576);
  });

  it("disables diagnostics when rotation fails without growing the active log", () => {
    const { backend } = fakeBackend();
    const logs = path.join(temporaryDirectory(), "logs");
    fs.mkdirSync(logs);
    const mainLog = path.join(logs, "main.log");
    fs.writeFileSync(mainLog, "x".repeat(1_048_550));
    const diagnostics = initializeDiagnostics(logs, backend);

    const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("canary-secret"); // pragma: allowlist secret
    });
    diagnostics.record("window", { action: "show" });
    rename.mockRestore();
    diagnostics.record("window", { action: "hide" });

    expect(fs.statSync(mainLog).size).toBe(1_048_550);
  });

  it("falls back to a no-op logger when initialization fails", () => {
    const { backend, messages } = fakeBackend();
    const parent = temporaryDirectory();
    const file = path.join(parent, "not-a-directory");
    fs.writeFileSync(file, "occupied");

    const diagnostics = initializeDiagnostics(path.join(file, "logs"), backend);
    diagnostics.record("window", { action: "show" });

    expect(messages).toEqual([]);
  });

  it("refuses symlinked log paths, including dangling ones", () => {
    for (const filename of ["main.log", "main.old.log"]) {
      const { backend, messages } = fakeBackend();
      const parent = temporaryDirectory();
      const logs = path.join(parent, "logs");
      const target = path.join(parent, "target");
      fs.mkdirSync(logs);
      fs.symlinkSync(target, path.join(logs, filename));

      initializeDiagnostics(logs, backend).record("window", { action: "show" });

      expect(messages).toEqual([]);
      expect(fs.existsSync(target)).toBe(false);
    }
  });

  it("refuses a symlinked log directory or parent directory", () => {
    for (const linked of ["logs", "."]) {
      const { backend, messages } = fakeBackend();
      const root = temporaryDirectory();
      const target = path.join(root, "target");
      const profile = path.join(root, "profile");
      fs.mkdirSync(path.join(target, "logs"), { recursive: true });
      fs.chmodSync(target, 0o755);
      fs.chmodSync(path.join(target, "logs"), 0o755);
      if (linked === ".") {
        fs.symlinkSync(target, profile);
      } else {
        fs.mkdirSync(profile);
        fs.symlinkSync(path.join(target, "logs"), path.join(profile, "logs"));
      }

      initializeDiagnostics(path.join(profile, "logs"), backend).record("window", { action: "show" });

      expect(messages).toEqual([]);
      expect(fs.readdirSync(path.join(target, "logs"))).toEqual([]);
      expect(fs.statSync(path.join(target, "logs")).mode & 0o777).toBe(0o755);
    }
  });

  it("allows symlinks above the application directory", () => {
    const { backend } = fakeBackend();
    const root = temporaryDirectory();
    fs.mkdirSync(path.join(root, "real"));
    fs.symlinkSync(path.join(root, "real"), path.join(root, "home"));

    initializeDiagnostics(path.join(root, "home", "profile", "logs"), backend).record("window", { action: "show" });

    expect(fs.readFileSync(path.join(root, "real", "profile", "logs", "main.log"), "utf8")).toContain('"action":"show"');
  });

  it("does not follow a log file replaced by a symlink after initialization", () => {
    const { backend } = fakeBackend();
    const root = temporaryDirectory();
    const logs = path.join(root, "logs");
    const target = path.join(root, "target");
    fs.writeFileSync(target, "untouched", { mode: 0o644 });
    fs.chmodSync(target, 0o644);
    const diagnostics = initializeDiagnostics(logs, backend);
    diagnostics.record("window", { action: "show" });

    fs.rmSync(path.join(logs, "main.log"));
    fs.symlinkSync(target, path.join(logs, "main.log"));
    diagnostics.record("window", { action: "hide" });

    expect(fs.readFileSync(target, "utf8")).toBe("untouched");
    expect(fs.statSync(target).mode & 0o777).toBe(0o644);
  });

  it("does not follow a log directory replaced by a symlink after initialization", () => {
    const { backend } = fakeBackend();
    const root = temporaryDirectory();
    const logs = path.join(root, "logs");
    const target = path.join(root, "target");
    fs.mkdirSync(target);
    const diagnostics = initializeDiagnostics(logs, backend);

    fs.renameSync(logs, path.join(root, "moved"));
    fs.symlinkSync(target, logs);
    diagnostics.record("window", { action: "show" });

    expect(fs.readdirSync(target)).toEqual([]);
  });

  it("disables subsequent writes after a backend failure", () => {
    const { backend, messages } = fakeBackend();
    let calls = 0;
    backend.info = () => {
      calls += 1;
      throw new Error("canary-secret"); // pragma: allowlist secret
    };
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), backend);

    diagnostics.record("window", { action: "show" });
    diagnostics.record("window", { action: "hide" });

    expect(calls).toBe(1);
    expect(messages).toEqual([]);
  });

  it("suppresses electron-log internal and console errors without serializing them", () => {
    const { backend, messages } = fakeBackend();
    const diagnostics = initializeDiagnostics(path.join(temporaryDirectory(), "logs"), backend);

    backend.processInternalErrorFn(new Error("canary-secret")); // pragma: allowlist secret
    backend.transports.console.writeFn({ data: ["canary-secret"] }); // pragma: allowlist secret
    diagnostics.record("window", { action: "show" });

    expect(messages).toEqual([]);
  });
});
