import fs from "node:fs";
import path from "node:path";

const { O_APPEND, O_CREAT, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY } = fs.constants;
const MAIN_LOG = "main.log";
const OLD_LOG = "main.old.log";
const STALE_LOG = /^main(?:\.log\.\d+|\.\d+\.log|\.old\.old\.log)$/;

export const MAX_LOG_SIZE = 1_048_576;

// Node has no openat(2). Resolving through a held descriptor keeps every
// operation in the directory that was checked, even if its path is replaced.
function entryPath(directory: number, name: string): string {
  return `/proc/self/fd/${directory}/${name}`;
}

function openDirectory(directory: string): number {
  return fs.openSync(directory, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
}

function openLogsDirectory(logsDirectory: string): number {
  const parentPath = path.dirname(logsDirectory);
  const name = path.basename(logsDirectory);
  fs.mkdirSync(parentPath, { mode: 0o700, recursive: true });
  const parent = openDirectory(parentPath);
  try {
    try {
      fs.mkdirSync(entryPath(parent, name), { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return openDirectory(entryPath(parent, name));
  } finally {
    fs.closeSync(parent);
  }
}

/** Runs an operation on a regular file's descriptor, never following a symlink. */
function withLogFile(
  directory: number,
  name: string,
  flags: number,
  use: (file: number, size: number) => void,
): void {
  // O_NONBLOCK stops a FIFO from blocking the main process before it is rejected.
  const file = fs.openSync(entryPath(directory, name), flags | O_WRONLY | O_NOFOLLOW | O_NONBLOCK, 0o600);
  try {
    const stats = fs.fstatSync(file);
    if (!stats.isFile()) throw new Error("Diagnostic path is not a regular file");
    fs.fchmodSync(file, 0o600);
    use(file, stats.size);
  } finally {
    fs.closeSync(file);
  }
}

/**
 * Prepares a private log directory and returns a function that appends one line,
 * rotating first when the line would exceed the size limit. Both throw on failure.
 */
export function openLogFiles(logsDirectory: string): (line: string) => void {
  const directory = openLogsDirectory(logsDirectory);
  try {
    fs.fchmodSync(directory, 0o700);
    for (const name of fs.readdirSync(entryPath(directory, "."))) {
      if (STALE_LOG.test(name)) {
        fs.rmSync(entryPath(directory, name), { force: true });
      } else if (name === MAIN_LOG || name === OLD_LOG) {
        withLogFile(directory, name, 0, (file, size) => {
          if (size > MAX_LOG_SIZE) fs.ftruncateSync(file, MAX_LOG_SIZE);
        });
      }
    }
  } catch (error) {
    fs.closeSync(directory);
    throw error;
  }

  return (line) => {
    const encoded = Buffer.from(`${line}\n`, "utf8");
    if (encoded.byteLength > MAX_LOG_SIZE) throw new Error("Diagnostic record exceeds log size");
    let full = false;
    const append = (file: number, size: number): void => {
      full = size + encoded.byteLength > MAX_LOG_SIZE;
      if (!full) fs.appendFileSync(file, encoded);
    };
    withLogFile(directory, MAIN_LOG, O_APPEND | O_CREAT, append);
    if (!full) return;
    fs.renameSync(entryPath(directory, MAIN_LOG), entryPath(directory, OLD_LOG));
    withLogFile(directory, MAIN_LOG, O_APPEND | O_CREAT, append);
    if (full) throw new Error("Diagnostic log could not be rotated");
  };
}
