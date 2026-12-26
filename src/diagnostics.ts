import electronLog from "electron-log/main";
import { openLogFiles } from "./log-files.js";

const SAFE_VERSION = /^[A-Za-z0-9._+-]{1,64}$/;

/** Returns the value to log, or undefined when nothing about it is safe to log. */
type Field<T> = { sanitize: (value: unknown) => T | undefined };
type OptionalField<T> = Field<T> & { optional: true };

// These are the only kinds of field that exist. None passes arbitrary text
// through, so an event cannot be defined in a way that logs private content.
const version: Field<string> = {
  sanitize: (value) => typeof value === "string" && SAFE_VERSION.test(value) ? value : "unknown",
};
const integer: Field<number> = {
  sanitize: (value) => typeof value === "number" && Number.isSafeInteger(value) ? value : undefined,
};
const boolean: Field<boolean> = {
  sanitize: (value) => typeof value === "boolean" ? value : undefined,
};

function oneOf<const T extends string>(...values: T[]): { sanitize: (value: unknown) => T | "unknown" } {
  return { sanitize: (value) => values.find((candidate) => candidate === value) ?? "unknown" };
}

function optional<T>(field: Field<T>): OptionalField<T> {
  return { ...field, optional: true };
}

const navigationCategory = oneOf("internal", "ordinary-external", "attachment-external", "denied");
const processGoneReason = oneOf(
  "clean-exit",
  "abnormal-exit",
  "killed",
  "crashed",
  "oom",
  "launch-failed",
  "integrity-failure",
  "memory-eviction",
);
const childProcessType = oneOf(
  "utility",
  "zygote",
  "sandbox-helper",
  "gpu",
  "pepper-plugin",
  "pepper-plugin-broker",
);

/** Every event that can be logged. Types and runtime sanitizing both derive from this. */
export const DIAGNOSTIC_EVENTS = {
  app_start: {
    app_version: version,
    electron_version: version,
    chromium_version: version,
    platform: oneOf("linux"),
    kernel: version,
    architecture: oneOf("x64", "arm64"),
  },
  app_stop: { reason: oneOf("quit", "startup-failure") },
  launch: { mode: oneOf("visible", "hidden"), packaged: boolean },
  second_instance: { action: oneOf("show", "internal-route", "external-open", "rejected") },
  window: { action: oneOf("show", "hide", "tray-activate", "close-request") },
  navigation: {
    kind: navigationCategory,
    outcome: oneOf("routed", "opened", "blocked", "failed"),
  },
  load_failure: { error_code: integer, kind: navigationCategory },
  renderer_status: {
    status: oneOf("unresponsive", "responsive", "gone"),
    reason: optional(processGoneReason),
    exit_code: optional(integer),
  },
  child_process_gone: {
    type: childProcessType,
    reason: processGoneReason,
    exit_code: optional(integer),
  },
  download: { outcome: oneOf("allowed", "rejected", "cancelled", "interrupted", "completed") },
  main_failure: {
    source: oneOf("startup", "external-open", "uncaught-exception-monitor", "unhandled-rejection"),
  },
} satisfies Record<string, Record<string, Field<unknown> | OptionalField<unknown>>>;

type FieldValue<F> = F extends { sanitize: (value: unknown) => infer T } ? Exclude<T, undefined> : never;
type OptionalNames<S> = { [K in keyof S]: S[K] extends { optional: true } ? K : never }[keyof S];
type EventFields<S> =
  & { [K in Exclude<keyof S, OptionalNames<S>>]: FieldValue<S[K]> }
  & { [K in OptionalNames<S>]?: FieldValue<S[K]> };
type DiagnosticEvents = { [E in keyof typeof DIAGNOSTIC_EVENTS]: EventFields<typeof DIAGNOSTIC_EVENTS[E]> };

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

function sanitizeEvent(event: string, value: unknown): Record<string, unknown> | null {
  if (!Object.hasOwn(DIAGNOSTIC_EVENTS, event)) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const schema: Record<string, Field<unknown> | OptionalField<unknown>> = DIAGNOSTIC_EVENTS[event as DiagnosticEventName];
  if (Object.keys(value).some((name) => !Object.hasOwn(schema, name))) return null;

  const result: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(schema)) {
    const present = Object.hasOwn(value, name);
    const safe = present ? field.sanitize((value as Record<string, unknown>)[name]) : undefined;
    if (safe !== undefined) result[name] = safe;
    else if (!("optional" in field)) return null;
  }
  return result;
}

export function normalizeRendererReason(reason: string): FieldValue<typeof processGoneReason> {
  return processGoneReason.sanitize(reason);
}

export function normalizeChildProcessType(type: string): FieldValue<typeof childProcessType> {
  return childProcessType.sanitize(type.toLowerCase().replaceAll(" ", "-"));
}

export function initializeDiagnostics(logsDirectory: string, backend: LogBackend = electronLog as unknown as LogBackend): Diagnostics {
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

    const appendLine = openLogFiles(logsDirectory);
    const secureFile = ((message: LogMessage) => {
      const line = message.data[0];
      if (typeof line !== "string") throw new Error("Invalid diagnostic record");
      appendLine(line);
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
