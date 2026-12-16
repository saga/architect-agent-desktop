import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** Persisted state is private to the current user. */
const DEFAULT_MODE = 0o600;

export interface JsonWriteOptions {
  /** Permission bits for the new file. Defaults to 0o600. */
  mode?: number;
}

/**
 * Write JSON to a file without ever leaving a partially written document behind.
 *
 * The previous implementation overwrote the target in place, so a crash, a full
 * disk or a forced quit during `writeFileSync` truncated settings and sessions.
 * Here the payload goes to a sibling temporary file, is flushed with fsync and
 * then renamed over the target, which is atomic on a single filesystem.
 */
export function writeJsonAtomic(filePath: string, value: unknown, options: JsonWriteOptions = {}): void {
  const mode = options.mode ?? DEFAULT_MODE;
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });

  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`
  );

  let handle: number | undefined;
  try {
    handle = openSync(tempPath, "wx", mode);
    writeSync(handle, JSON.stringify(value, null, 2) + "\n");
    fsyncSync(handle);
    closeSync(handle);
    handle = undefined;
    // Rename replaces the inode, so an existing file also picks up `mode`.
    renameSync(tempPath, filePath);
    fsyncDirectory(directory);
  } catch (error) {
    if (handle !== undefined) {
      try { closeSync(handle); } catch { /* best effort cleanup */ }
    }
    try { rmSync(tempPath, { force: true }); } catch { /* best effort cleanup */ }
    throw error;
  }
}

/** Best-effort directory fsync so a power loss cannot lose the rename itself. */
function fsyncDirectory(directory: string): void {
  let handle: number | undefined;
  try {
    handle = openSync(directory, "r");
    fsyncSync(handle);
  } catch {
    // Some platforms (notably Windows) do not allow opening/fsyncing directories.
  } finally {
    if (handle !== undefined) {
      try { closeSync(handle); } catch { /* best effort */ }
    }
  }
}

export type JsonLoadResult =
  | { status: "ok"; value: unknown }
  | { status: "missing" }
  | { status: "corrupt"; quarantinedPath: string | null; error: unknown };

/**
 * Move a corrupt state file aside (`<file>.corrupt-<timestamp>`) instead of
 * letting the next save silently overwrite and destroy the only copy.
 * Returns the quarantine path, or null when the file could not be moved.
 */
export function quarantineJsonFile(filePath: string): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
  const target = `${filePath}.corrupt-${stamp}`;
  try {
    renameSync(filePath, target);
    return target;
  } catch {
    return null;
  }
}

/**
 * Load a JSON state file distinguishing the three cases the previous
 * `try { JSON.parse(...) } catch { return null }` conflated:
 * - missing (first launch): caller falls back to defaults, nothing to preserve;
 * - ok: parsed value;
 * - corrupt (half-written, torn, edited badly): the file is quarantined so the
 *   caller's fallback defaults are never written over the only original copy.
 */
export function readJsonStateFile(filePath: string): JsonLoadResult {
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { status: "missing" };
    return { status: "corrupt", quarantinedPath: quarantineJsonFile(filePath), error };
  }
  try {
    return { status: "ok", value: JSON.parse(text) as unknown };
  } catch (error) {
    return { status: "corrupt", quarantinedPath: quarantineJsonFile(filePath), error };
  }
}
