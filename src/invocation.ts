export type LaunchMode = "normal" | "hidden";

export type Invocation = {
  mode: LaunchMode;
  url?: string;
};

export type InvocationResult =
  | { ok: true; invocation: Invocation }
  | { ok: false; error: string };

// Electron adds these to the arguments it forwards to the running instance.
const ELECTRON_RUNTIME_ARGS = new Set([
  "--allow-file-access-from-files",
  "--ozone-platform=wayland",
  "--ozone-platform=x11",
]);

export function filterElectronRuntimeArgs(args: readonly string[]): string[] {
  return args.filter((arg) => !ELECTRON_RUNTIME_ARGS.has(arg));
}

export function parseInvocation(args: readonly string[]): InvocationResult {
  let mode: LaunchMode = "normal";
  let url: string | undefined;

  for (const arg of args) {
    if (arg === "--hidden") {
      if (mode !== "normal") {
        return { ok: false, error: "launch modes cannot be combined" };
      }
      mode = "hidden";
      continue;
    }

    if (arg.startsWith("-")) {
      return { ok: false, error: `unknown option: ${arg}` };
    }

    if (url !== undefined) {
      return { ok: false, error: "only one URL may be opened at a time" };
    }
    url = arg;
  }

  if (mode === "hidden" && url !== undefined) {
    return { ok: false, error: "hidden mode cannot open a URL" };
  }

  return {
    ok: true,
    invocation: url === undefined ? { mode } : { mode, url },
  };
}
