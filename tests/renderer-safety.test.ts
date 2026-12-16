import { describe, expect, it } from "vitest";
import { sanitizeEChartsOption } from "../src/renderer/components/chart-option-sanitize";
import { isSafeExternalUrl, safeExternalHref, safeRemoteImageUrl } from "../src/renderer/url-safety";
import { parseAgentTraceEvents, parseAgentTraceSessions } from "../src/shared/agent-trace";

describe("A2UI v0 chart option sanitizer", () => {
  it("keeps a plain option and forces richText tooltips", () => {
    const result = sanitizeEChartsOption({ series: [{ type: "line", data: [1, 2, 3] }], tooltip: {} });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.option.tooltip).toMatchObject({ renderMode: "richText" });
  });

  it("rejects callbacks, HTML and prototype keys without throwing", () => {
    expect(sanitizeEChartsOption({ onClick: () => undefined }).ok).toBe(false);
    expect(sanitizeEChartsOption({ title: { text: "<img src=x>" } }).ok).toBe(false);
    expect(sanitizeEChartsOption(JSON.parse('{"__proto__":{}}')).ok).toBe(false);
  });

  it("rejects oversized payloads", () => {
    expect(sanitizeEChartsOption({ series: [{ data: "x".repeat(60_000) }] }).ok).toBe(false);
  });
});

describe("renderer URL safety", () => {
  it("allows only http(s), mailto and in-page anchors for links", () => {
    expect(safeExternalHref("https://example.com/a")).toBe("https://example.com/a");
    expect(safeExternalHref("#section")).toBe("#section");
    expect(safeExternalHref("mailto:a@example.com")).toBe("mailto:a@example.com");
    expect(safeExternalHref("javascript:alert(1)")).toBeUndefined();
    expect(safeExternalHref("data:text/html,x")).toBeUndefined();
    expect(safeExternalHref("/relative")).toBeUndefined();
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
  });

  it("renders remote images from https only", () => {
    expect(safeRemoteImageUrl("https://example.com/i.png")).toBe("https://example.com/i.png");
    expect(safeRemoteImageUrl("http://example.com/i.png")).toBeUndefined();
    expect(safeRemoteImageUrl("data:image/svg+xml,x")).toBeUndefined();
  });
});

describe("trace IPC runtime validation", () => {
  it("drops malformed session rows and normalizes optional fields", () => {
    const rows = [
      { id: "s1", workspacePath: "/tmp/project", updatedAt: "2026-01-01", messageCount: "3" },
      { id: "" },
      null,
    ];
    expect(parseAgentTraceSessions(rows)).toEqual([{
      id: "s1", workspacePath: "/tmp/project", createdAt: "", updatedAt: "2026-01-01",
      messageCount: 3, eventCount: 0, lastMessagePreview: null, lastMessageKind: null, lastEventType: null,
    }]);
  });

  it("drops malformed event rows and keeps the parsed payload", () => {
    const rows = [
      { id: "e1", sessionId: "s1", traceId: "t1", type: "tool.call", sequence: 2, timestamp: "2026-01-01", payloadComplete: true, data: { ok: true } },
      { id: "e2", sessionId: "s1" },
    ];
    const events = parseAgentTraceEvents(rows);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: "e1", sequence: 2, payloadComplete: true, data: { ok: true } });
  });
});
