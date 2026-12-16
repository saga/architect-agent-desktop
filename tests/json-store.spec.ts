import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readJsonStateFile, writeJsonAtomic } from "../src/main/json-store";

const directories: string[] = [];

function tempDir(): string {
  const directory = mkdtempSync(path.join(tmpdir(), "architect-json-store-"));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("writeJsonAtomic", () => {
  it("writes readable JSON and leaves no temporary file behind", () => {
    const directory = tempDir();
    const file = path.join(directory, "state.json");

    writeJsonAtomic(file, { version: 1, items: ["a", "b"] });

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, items: ["a", "b"] });
    expect(readdirSync(directory)).toEqual(["state.json"]);
  });

  it("replaces an existing document in one step", () => {
    const directory = tempDir();
    const file = path.join(directory, "state.json");

    writeJsonAtomic(file, { revision: 1 });
    writeJsonAtomic(file, { revision: 2 });

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ revision: 2 });
    expect(readdirSync(directory)).toEqual(["state.json"]);
  });

  it("creates missing parent directories", () => {
    const file = path.join(tempDir(), "nested", "deeper", "state.json");

    writeJsonAtomic(file, { ok: true });

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ ok: true });
  });

  it.skipIf(process.platform === "win32")("writes private files", () => {
    const file = path.join(tempDir(), "state.json");

    writeJsonAtomic(file, { ok: true });

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("reports a missing file distinctly from a corrupt one", () => {
    const file = path.join(tempDir(), "absent.json");
    expect(readJsonStateFile(file)).toEqual({ status: "missing" });
  });

  it("returns parsed values for a healthy file", () => {
    const file = path.join(tempDir(), "state.json");
    writeFileSync(file, JSON.stringify({ ok: true }));
    expect(readJsonStateFile(file)).toEqual({ status: "ok", value: { ok: true } });
  });

  it("quarantines a corrupt file instead of leaving it to be overwritten", () => {
    const directory = tempDir();
    const file = path.join(directory, "state.json");
    writeFileSync(file, "{half-written");

    const result = readJsonStateFile(file);

    expect(result.status).toBe("corrupt");
    if (result.status === "corrupt") {
      expect(result.quarantinedPath).toBeTruthy();
      // The original bytes survive for manual recovery...
      expect(readFileSync(result.quarantinedPath as string, "utf8")).toBe("{half-written");
    }
    // ...and the original path is now free for a fresh default-state write.
    expect(() => readFileSync(file, "utf8")).toThrow();
    expect(readJsonStateFile(file)).toEqual({ status: "missing" });
    expect(readdirSync(directory)).toHaveLength(1);
  });

  it.skipIf(process.platform === "win32")("tightens permissions on a file created with a wider mode", () => {
    const directory = tempDir();
    const file = path.join(directory, "state.json");
    writeFileSync(file, "{}", { mode: 0o644 });

    writeJsonAtomic(file, { ok: true });

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
