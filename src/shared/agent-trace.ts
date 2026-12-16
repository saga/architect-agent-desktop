import type { AgentTraceEvent, AgentTraceSession } from "./types";

/**
 * Runtime validation for trace rows crossing IPC. The BrowserApi types now
 * declare these shapes, but the values arrive from SQLite via the main
 * process; dropping malformed rows here keeps a store/migration drift from
 * silently corrupting the explorer UI with unchecked `as` casts.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberOrZero(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function parseAgentTraceSessions(value: unknown): AgentTraceSession[] {
  if (!Array.isArray(value)) return [];
  const sessions: AgentTraceSession[] = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.id !== "string" || !row.id) continue;
    sessions.push({
      id: row.id,
      workspacePath: stringOrNull(row.workspacePath),
      createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : "",
      messageCount: numberOrZero(row.messageCount),
      eventCount: numberOrZero(row.eventCount),
      lastMessagePreview: stringOrNull(row.lastMessagePreview),
      lastMessageKind: stringOrNull(row.lastMessageKind),
      lastEventType: stringOrNull(row.lastEventType),
    });
  }
  return sessions;
}

export function parseAgentTraceEvents(value: unknown): AgentTraceEvent[] {
  if (!Array.isArray(value)) return [];
  const events: AgentTraceEvent[] = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    if (typeof row.id !== "string" || !row.id) continue;
    if (typeof row.sessionId !== "string" || typeof row.traceId !== "string" || typeof row.type !== "string") continue;
    events.push({
      id: row.id,
      sessionId: row.sessionId,
      traceId: row.traceId,
      sequence: numberOrZero(row.sequence),
      timestamp: typeof row.timestamp === "string" ? row.timestamp : "",
      workspacePath: stringOrNull(row.workspacePath),
      provider: stringOrNull(row.provider),
      model: stringOrNull(row.model),
      type: row.type,
      status: stringOrNull(row.status),
      payloadComplete: row.payloadComplete === true,
      data: row.data,
    });
  }
  return events;
}
