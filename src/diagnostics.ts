import fs from "node:fs";
import path from "node:path";
import electronLog from "electron-log/main";

const MAX_LOG_SIZE = 1_048_576;
const SAFE_VERSION = /^[A-Za-z0-9._+-]{1,64}$/;
const RENDERER_REASONS = [
  "clean-exit",
  "abnormal-exit",
  "killed",
  "crashed",
  "oom",
  "launch-failed",
  "integrity-failure",
  "memory-eviction",
] as const;
const CHILD_PROCESS_TYPES = [
  "utility",
  "zygote",
  "sandbox-helper",
  "gpu",
  "pepper-plugin",
  "pepper-plugin-broker",
] as const;

type RendererReason = typeof RENDERER_REASONS[number] | "unknown";
type ChildProcessType = typeof CHILD_PROCESS_TYPES[number] | "unknown";

type DiagnosticEvents = {
  app_start: {
    app_version: string;
    electron_version: string;
    chromium_version: string;
    platform: "linux" | "unknown";
    kernel: string;
    architecture: "x64" | "arm64" | "unknown";
  };
  app_stop: { reason: "quit" | "startup-failure" | "unknown" };
  launch: { mode: "visible" | "hidden"; packaged: boolean };
  second_instance: {
    action: "show" | "internal-route" | "external-open" | "rejected" | "unknown";
  };
  window: { action: "show" | "hide" | "tray-activate" | "close-request" | "unknown" };
  navigation: {
    kind: "internal" | "ordinary-external" | "attachment-external" | "denied" | "unknown";
    outcome: "routed" | "opened" | "blocked" | "failed" | "unknown";
  };
  load_failure: {
    error_code: number;
    kind: "internal" | "ordinary-external" | "attachment-external" | "denied" | "unknown";
  };
  renderer_status: {
    status: "unresponsive" | "responsive" | "gone";
    reason?: RendererReason;
    exit_code?: number;
  };
  child_process_gone: {
    type: ChildProcessType;
    reason: RendererReason;
    exit_code?: number;
  };
  download: {
    outcome: "allowed" | "rejected" | "cancelled" | "interrupted" | "completed" | "unknown";
  };
  main_failure: {
    source: "startup" | "external-open" | "uncaught-exception-monitor" | "unhandled-rejection" | "unknown";
  };
};

export type DiagnosticEventName = keyof DiagnosticEvents;
export type NavigationDiagnosticKind = DiagnosticEvents["navigation"]["kind"];
export type NavigationDiagnosticOutcome = DiagnosticEvents["navigation"]["outcome"];

export type Diagnostics = {
  record<E extends DiagnosticEventName>(event: E, fields: DiagnosticEvents[E]): void;
};

type LogMessage = { data: unknown[] };
type LogTransport = ((message: LogMessage) => void) & { level: string | false };
type ConsoleTransport = LogTransport & { writeFn: (message: LogMessage) => void };
type LogBackend = {
  info(message: string): void;
  processInternalErrorFn: (error: unknown) => void;
  transports: Record<string, LogTransport | null> & {
    console: ConsoleTransport;
    file: LogTransport;
    ipc: LogTransport;
    remote: LogTransport;
  };
};

const NOOP_DIAGNOSTICS: Diagnostics = { record: () => {} };

function safeVersion(value: unknown): string {
  return typeof value === "string" && SAFE_VERSION.test(value) ? value : "unknown";
}

function safeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

function enumValue<T extends string>(value: unknown, values: readonly T[]): T | "unknown" {
  return typeof value === "string" && values.includes(value as T) ? value as T : "unknown";
}

function exactFields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === names.length && keys.every((key) => names.includes(key));
}

function optionalFields(value: unknown, required: readonly string[], optional: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key))
    && keys.every((key) => required.includes(key) || optional.includes(key));
}

function sanitizeEvent(event: string, value: unknown): Record<string, unknown> | null {
  switch (event) {
    case "app_start":
      if (!exactFields(value, ["app_version", "electron_version", "chromium_version", "platform", "kernel", "architecture"])) return null;
      return {
        app_version: safeVersion(value.app_version),
        electron_version: safeVersion(value.electron_version),
        chromium_version: safeVersion(value.chromium_version),
        platform: enumValue(value.platform, ["linux"]),
        kernel: safeVersion(value.kernel),
        architecture: enumValue(value.architecture, ["x64", "arm64"]),
      };
    case "app_stop":
      if (!exactFields(value, ["reason"])) return null;
      return { reason: enumValue(value.reason, ["quit", "startup-failure"]) };
    case "launch":
      if (!exactFields(value, ["mode", "packaged"]) || typeof value.packaged !== "boolean") return null;
      return { mode: enumValue(value.mode, ["visible", "hidden"]), packaged: value.packaged };
    case "second_instance":
      if (!exactFields(value, ["action"])) return null;
      return { action: enumValue(value.action, ["show", "internal-route", "external-open", "rejected"]) };
    case "window":
      if (!exactFields(value, ["action"])) return null;
      return { action: enumValue(value.action, ["show", "hide", "tray-activate", "close-request"]) };
    case "navigation":
      if (!exactFields(value, ["kind", "outcome"])) return null;
      return {
        kind: enumValue(value.kind, ["internal", "ordinary-external", "attachment-external", "denied"]),
        outcome: enumValue(value.outcome, ["routed", "opened", "blocked", "failed"]),
      };
    case "load_failure": {
      if (!exactFields(value, ["error_code", "kind"])) return null;
      const errorCode = safeInteger(value.error_code);
      if (errorCode === undefined) return null;
      return {
        error_code: errorCode,
        kind: enumValue(value.kind, ["internal", "ordinary-external", "attachment-external", "denied"]),
      };
    }
    case "renderer_status": {
      if (!optionalFields(value, ["status"], ["reason", "exit_code"])) return null;
      const result: Record<string, unknown> = {
        status: enumValue(value.status, ["unresponsive", "responsive", "gone"]),
      };
      if ("reason" in value) result.reason = enumValue(value.reason, RENDERER_REASONS);
      const exitCode = safeInteger(value.exit_code);
      if (exitCode !== undefined) result.exit_code = exitCode;
      return result;
    }
    case "child_process_gone": {
      if (!optionalFields(value, ["type", "reason"], ["exit_code"])) return null;
      const result: Record<string, unknown> = {
        type: enumValue(value.type, CHILD_PROCESS_TYPES),
        reason: enumValue(value.reason, RENDERER_REASONS),
      };
      const exitCode = safeInteger(value.exit_code);
      if (exitCode !== undefined) result.exit_code = exitCode;
      return result;
    }
    case "download":
      if (!exactFields(value, ["outcome"])) return null;
      return { outcome: enumValue(value.outcome, ["allowed", "rejected", "cancelled", "interrupted", "completed"]) };
    case "main_failure":
      if (!exactFields(value, ["source"])) return null;
      return { source: enumValue(value.source, ["startup", "external-open", "uncaught-exception-monitor", "unhandled-rejection"]) };
    default:
      return null;
  }
}

export function normalizeRendererReason(reason: string): RendererReason {
  return enumValue(reason, RENDERER_REASONS);
}

export function normalizeChildProcessType(type: string): ChildProcessType {
  const normalized = type.toLowerCase().replaceAll(" ", "-");
  return enumValue(normalized, CHILD_PROCESS_TYPES);
}

export function initializeDiagnostics(logsDirectory: string, backend: LogBackend = electronLog as unknown as LogBackend): Diagnostics {
  const mainLog = path.join(logsDirectory, "main.log");
  const oldLog = path.join(logsDirectory, "main.old.log");
  let disabled = false;

  try {
    backend.transports.console.level = false;
    backend.transports.console.writeFn = () => {
      disabled = true;
    };
    backend.transports.file.level = false;
    backend.transports.ipc.level = false;
    backend.transports.remote.level = false;
    backend.processInternalErrorFn = () => {
      disabled = true;
    };

    fs.mkdirSync(logsDirectory, { mode: 0o700, recursive: true });
    fs.chmodSync(logsDirectory, 0o700);
    for (const filename of fs.readdirSync(logsDirectory)) {
      if (/^main(?:\.log\.\d+|\.\d+\.log|\.old\.old\.log)$/.test(filename)) {
        fs.rmSync(path.join(logsDirectory, filename), { force: true });
      }
    }
    for (const filename of [mainLog, oldLog]) {
      const stats = fs.lstatSync(filename, { throwIfNoEntry: false });
      if (!stats) continue;
      if (!stats.isFile()) throw new Error("Diagnostic path is not a regular file");
      if (stats.size > MAX_LOG_SIZE) fs.truncateSync(filename, MAX_LOG_SIZE);
      fs.chmodSync(filename, 0o600);
    }

    const secureFile = ((message: LogMessage) => {
      const line = message.data[0];
      if (typeof line !== "string") throw new Error("Invalid diagnostic record");
      const encoded = Buffer.from(`${line}\n`, "utf8");
      if (encoded.byteLength > MAX_LOG_SIZE) throw new Error("Diagnostic record exceeds log size");
      const currentSize = fs.existsSync(mainLog) ? fs.statSync(mainLog).size : 0;
      if (currentSize + encoded.byteLength > MAX_LOG_SIZE) {
        fs.rmSync(oldLog, { force: true });
        fs.renameSync(mainLog, oldLog);
        fs.chmodSync(oldLog, 0o600);
      }
      fs.appendFileSync(mainLog, encoded, { flag: "a", mode: 0o600 });
      fs.chmodSync(mainLog, 0o600);
    }) as LogTransport;
    secureFile.level = "info";
    backend.transports.secureFile = secureFile;
  } catch {
    return NOOP_DIAGNOSTICS;
  }

  return {
    record(event, fields) {
      if (disabled) return;
      const safeFields = sanitizeEvent(event, fields);
      if (!safeFields) return;
      try {
        backend.info(JSON.stringify({ timestamp: new Date().toISOString(), event, ...safeFields }));
      } catch {
        disabled = true;
      }
    },
  };
}
