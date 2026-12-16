import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  userData: "",
  exit: vi.fn(),
  showMessageBox: vi.fn(async () => ({ response: 0 })),
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => state.userData,
    getVersion: () => "0.0.0-test",
    isReady: () => true,
    exit: state.exit,
    relaunch: vi.fn(),
  },
  dialog: { showMessageBox: state.showMessageBox },
  shell: { openPath: vi.fn(async () => "") },
}));

import { handleUnhandledRejection, installCrashHandlers } from "../src/main/diagnostics";

let directory = "";

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), "architect-diagnostics-"));
  state.userData = directory;
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("handleUnhandledRejection", () => {
  it("records the rejection without exiting or opening the fatal dialog", () => {
    const logPath = handleUnhandledRejection(new Error("transient disk full"));

    expect(logPath).toBeTruthy();
    expect(existsSync(logPath as string)).toBe(true);
    expect(readFileSync(logPath as string, "utf8")).toContain("transient disk full");
    expect(state.exit).not.toHaveBeenCalled();
    expect(state.showMessageBox).not.toHaveBeenCalled();
  });

  it("deduplicates identical rejections inside the dedupe window", () => {
    expect(handleUnhandledRejection(new Error("transient disk full"))).toBeNull();
    expect(handleUnhandledRejection(new Error("a different failure"))).toBeTruthy();
    expect(state.exit).not.toHaveBeenCalled();
  });

  it("installCrashHandlers registers a non-fatal rejection listener", () => {
    const before = process.listeners("unhandledRejection");
    installCrashHandlers();
    const added = process.listeners("unhandledRejection").filter(listener => !before.includes(listener));
    expect(added).toHaveLength(1);
    for (const listener of added) process.removeListener("unhandledRejection", listener);
  });
});
