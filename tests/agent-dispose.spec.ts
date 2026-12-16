import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userData: "" }));

vi.mock("electron", () => ({
  app: {
    getPath: () => state.userData,
    getVersion: () => "0.0.0-test",
    isReady: () => true,
  },
  session: { defaultSession: { resolveProxy: vi.fn(async () => "DIRECT") } },
  utilityProcess: {
    fork: vi.fn(() => {
      throw new Error("utility process must not be forked in unit tests");
    }),
  },
}));

import { CopilotDesktopAgent } from "../src/main/copilot";
import type { AgentSettings } from "../src/shared/types";

let directory = "";

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), "architect-agent-dispose-"));
  state.userData = directory;
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function createAgent(): CopilotDesktopAgent {
  const settings: AgentSettings = {
    provider: "copilot",
    copilotModel: "",
    codebuddyModel: "",
    thinkingLevel: "medium",
    toolPermission: "none",
    memoryEmbeddingProvider: "disabled",
    memoryEmbeddingBaseUrl: "http://127.0.0.1:11434",
    memoryEmbeddingModel: "nomic-embed-text",
    systemPrompt: "test",
  };
  return new CopilotDesktopAgent(
    vi.fn(),
    {} as ConstructorParameters<typeof CopilotDesktopAgent>[1],
    settings,
  );
}

describe("CopilotDesktopAgent shutdown", () => {
  it("stop() is safe to call concurrently and repeatedly while idle", async () => {
    const agent = createAgent();
    await Promise.all([agent.stop(), agent.stop(), agent.stop()]);
    await agent.stop();
    await agent.dispose();
  });

  it("dispose() releases the memory store and is idempotent", async () => {
    const agent = createAgent();
    await agent.dispose();
    await agent.dispose();
    expect(() => agent.closeMemoryStoresSync()).not.toThrow();
    await agent.dispose();
  });
});
