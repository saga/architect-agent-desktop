export interface BrowserTabState {
  id: string;
  title: string;
  url: string;
  favicon: string | null;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface BrowserState {
  tabs: BrowserTabState[];
  activeTabId: string | null;
}

export interface BrowserDownloadEvent {
  id: number;
  fileName: string;
  status: "started" | "progress" | "completed" | "cancelled";
  receivedBytes: number;
  totalBytes: number;
  savePath?: string;
  /** Present when the download belongs to a Schedule-specific persistent Browser Profile. */
  scheduleId?: string;
}

export type AgentProvider = "copilot" | "codebuddy";
export interface AgentModelInfo {
  provider: AgentProvider;
  id: string;
  name: string;
  description?: string;
  effortOptions?: string[];
  contextWindowOptions?: Array<{ value: number; label: string }>;
  maxInputTokens?: number;
  /** 产品目录里的 credits 费率，如 "x0.03 credits" → 0.03；0 表示免费。 */
  credits?: number;
}
export type AgentThinkingLevel = "low" | "medium" | "high" | "xhigh";
export type AgentToolPermission = "none" | "browser-only" | "assisted" | "workspace" | "allow-all";
export interface AgentChatMessage {
  role: "user" | "assistant";
  content: string;
}
export interface AgentSettings {
  provider: AgentProvider;
  copilotModel: string;
  codebuddyModel: string;
  thinkingLevel: AgentThinkingLevel;
  toolPermission: AgentToolPermission;
  memoryEmbeddingProvider: "disabled" | "ollama";
  memoryEmbeddingBaseUrl: string;
  memoryEmbeddingModel: string;
  contextWindow?: number;
  systemPrompt: string;
}
export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  provider: "copilot",
  copilotModel: "",
  codebuddyModel: "",
  thinkingLevel: "medium",
  toolPermission: "none",
  memoryEmbeddingProvider: "disabled",
  memoryEmbeddingBaseUrl: "http://127.0.0.1:11434",
  memoryEmbeddingModel: "nomic-embed-text",
  systemPrompt: "You are a helpful desktop browser agent. Use browser tools to inspect the current page before answering, explain what you did, and keep responses concise. The application safety rules take priority over this prompt.",
};

/**
 * Provider events are a discriminated union: each variant carries only the
 * fields its producer actually sends, so renderer handlers narrow by `type`
 * instead of defensive optional-field checks on one bag type.
 */
export type CopilotEvent = { taskId?: string } & (
  | { type: "status"; status: string }
  | { type: "delta"; text: string; streaming?: boolean }
  | { type: "thinking"; text: string; streaming?: boolean }
  | { type: "message"; text: string }
  | { type: "error"; text: string }
  | { type: "done" }
  | { type: "tool"; toolId?: string; toolName?: string; toolDetail?: string; toolState?: "running" | "done" | "error" }
  | { type: "a2ui"; text: string }
  | { type: "a2ui-v1"; text: string }
  | { type: "interaction"; text: string; interactionId?: string; timestamp?: number }
);

/** A2UI 1.0 action sent from the renderer canvas back to the agent (shared contract). */
export interface RendererToAgentAction {
  name: string;
  surfaceId: string;
  sourceComponentId: string;
  timestamp: string;
  context: Record<string, unknown>;
  userMessage?: string;
  metadata?: { extensions?: Record<string, unknown> };
}
export interface RendererToAgentMessage {
  version: "1.0";
  action: RendererToAgentAction;
}

/** Shape returned by AgentTraceStore.listSessions over IPC (validated again in the renderer). */
export interface AgentTraceSession {
  id: string;
  workspacePath: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  eventCount: number;
  lastMessagePreview: string | null;
  lastMessageKind: string | null;
  lastEventType: string | null;
}

/** Shape returned by AgentTraceStore.query over IPC (`data` is the parsed payload). */
export interface AgentTraceEvent {
  id: string;
  sessionId: string;
  traceId: string;
  sequence: number;
  timestamp: string;
  workspacePath: string | null;
  provider: string | null;
  model: string | null;
  type: string;
  status: string | null;
  payloadComplete: boolean;
  data: unknown;
}

export type AgentPreferenceStrength = "explicit" | "strong_signal" | "repeated_correction";
export type AgentPreferencePriority = "normal" | "high";
export type AgentUserGoalLevel = "project" | "task";
export type AgentUserGoalStatus = "active" | "blocked" | "completed" | "cancelled";
export interface AgentUserGoal {
  id: string;
  level: AgentUserGoalLevel;
  objective: string;
  expectedOutcome: string;
  constraints: string[];
  acceptanceCriteria: string[];
  status: AgentUserGoalStatus;
  confidence: number;
  evidence: string[];
  sourceSessionId: string | null;
  sourceTraceId: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}
export type AgentPreferenceOperator = "prefer" | "avoid" | "require" | "exclude" | "format" | "tone" | "instruction";
export interface AgentStructuredPreference {
  domain: string;
  key: string;
  operator: AgentPreferenceOperator;
  value: string;
  strength: AgentPreferenceStrength;
  priority: AgentPreferencePriority;
  appliesTo: string[];
  scope: string | null;
  validFrom: number;
  validUntil: number | null;
  sensitivity: "normal" | "sensitive";
}
export interface AgentMemoryNoteView {
  id: string;
  title: string;
  content: string;
  tags: string[];
  validation: "unverified" | "validated" | "disputed";
  claimType: "user_preference" | "user_intent" | "decision" | "project_fact" | "workflow_pattern" | "external_fact" | "unknown";
  preference?: AgentStructuredPreference | null;
  validationEvidence: { claimType: string; sourceCount: number; independentSessions: number; directUserSources: number; toolObservations: number; eligible: boolean; policy: string; reason: string } | null;
  externalVerification: { status: "single_domain_sources_recorded" | "multi_domain_sources_recorded"; sources: Array<{ sourceRef: string; url: string; domain: string; publisher: string; publishedAt: string | null }>; recordedAt: number; note: string } | null;
  confidence: number;
  pinned: boolean;
  importance: number;
  status: "active" | "archived" | "superseded";
  sourceRefs: string[];
  version: number;
  updatedAt: number;
  expiresAt: number | null;
  qualityScore: number | null;
  lastQualityReviewedAt: number | null;
}
export interface AgentMemoryDreamSchedule {
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastRunStatus: "success" | "error" | "running" | null;
  lastError: string | null;
  consecutiveFailures: number;
  updatedAt: number;
}
/** One row of `memory_dream_runs` as listed over IPC (snake_case column names preserved). */
export interface AgentMemoryDreamRunSummary {
  id: string;
  status: string;
  purpose: string;
  summary: string | null;
  source_count: number;
  max_source_created_at: number;
  created_at: number;
  started_at: number;
  completed_at: number | null;
  operation_count: number;
  rollback_reason: string | null;
}

/** A published knowledge page (representation) as listed over IPC. */
export interface AgentMemoryRepresentationView {
  id: string;
  slug: string;
  title: string;
  content: string;
  sourceNoteIds: string[];
  updatedAt: number;
  version: number;
  status: "active" | "archived";
}

/** One row of `memory_relationships` as listed over IPC (snake_case column names preserved). */
export interface AgentMemoryRelationship {
  id: string;
  scope_key: string;
  source_note_id: string;
  target_note_id: string;
  relationship: string;
  details: string;
  source_refs_json: string;
  created_at: number;
}

/** One committed Dreaming operation (audit detail); before/after are JSON snapshots. */
export interface AgentMemoryDreamOperation {
  sequence: number;
  entityType: string;
  entityId: string;
  operation: string;
  before: string | null;
  after: string | null;
  reason: string;
  createdAt: number;
}

export interface AgentMemorySnapshot {
  taskId: string;
  workspacePath: string | null;
  cursor: { createdAt: number; sessionId: string; messageId: string; transcriptRevision: number };
  dreamSchedule: AgentMemoryDreamSchedule;
  embeddingIndex: { enabled: boolean; provider: "disabled" | "ollama"; baseUrl: string; model: string; indexed: number; missing: number; total: number };
  notes: AgentMemoryNoteView[];
  relationships: AgentMemoryRelationship[];
  knowledge: AgentMemoryRepresentationView[];
  dreamRuns: AgentMemoryDreamRunSummary[];
}
export interface AgentMemoryDreamRunDetail {
  run: {
    id: string;
    status: string;
    purpose: "transcript" | "quality_review";
    summary: string;
    sourceCount: number;
    createdAt: number;
    startedAt: number;
    completedAt: number | null;
    maxSourceCreatedAt: number;
    evidence: Array<{ sourceId: string; sessionId: string; messageId: string; kind: string; content: string; createdAt: number; contentHash: string; revision?: number }>;
  };
  operations: AgentMemoryDreamOperation[];
}

export interface AgentSessionItem {
  id: string;
  kind: "user" | "assistant" | "thinking" | "tool" | "error" | "a2ui" | "a2ui-v1" | "interaction";
  content: string;
  toolName?: string;
  toolState?: "running" | "done" | "error";
  createdAt: number;
}

export type AgentWorkspaceMode = "sidepanel" | "pure";
export type AgentScheduleRepeat = "none" | "interval" | "daily" | "weekly" | "biweekly" | "monthly" | "yearly";
export type AgentScheduleRunStatus = "running" | "success" | "error";
export type AgentWorkspaceRightTab = "browser" | "files" | "results";
export interface AgentTask {
  id: string;
  sessionId: string;
  title: string;
  workspacePath: string | null;
  expertId: string | null;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
}
export interface AgentWorkspaceSummary extends WorkspaceProject {
  taskCount: number;
  updatedAt: number;
}
export interface AgentExpert {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  toolPermission: AgentToolPermission;
  /** Explicitly bypass the Expert tool allow-list; still constrained by global Agent permission. */
  allowAllTools: boolean;
  skills: string[];
  tools: string[];
  createdAt: number;
  updatedAt: number;
}
export interface AgentSchedule {
  id: string;
  title: string;
  prompt: string;
  workspacePath: string | null;
  expertId: string | null;
  /** Optional login/start page for this Schedule's isolated Browser Profile. */
  browserStartUrl?: string;
  runAt: string;
  repeat: AgentScheduleRepeat;
  intervalMinutes?: number;
  weekdays?: number[];
  monthDays?: number[];
  endsAt?: string | null;
  enabled: boolean;
  lastRunAt?: number;
  lastRunStatus?: "success" | "error";
  lastRunId?: string;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}
export interface AgentScheduleRun {
  id: string;
  scheduleId: string;
  scheduleTitle: string;
  trigger: "scheduled" | "manual";
  scheduledAt: string;
  taskId: string | null;
  previousTaskId?: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  status: AgentScheduleRunStatus;
  resultPreview?: string;
  error?: string;
}
export interface AgentWorkspacePreferences {
  mode: AgentWorkspaceMode;
  leftWidth: number;
  rightWidth: number;
  rightPanelVisible: boolean;
  rightPanelTab: AgentWorkspaceRightTab;
}
export type ProactiveCategory = "preference_confirmation" | "follow_up_confirmation" | "follow_up_due" | "repeated_tool_failure" | "blocker";
export type ProactiveFeedbackAction = "accept" | "dismiss" | "irrelevant" | "snooze" | "acted";
export type ProactiveCandidateStatus = "pending" | "accepted" | "rejected" | "expired";
export type AgentProactiveStatus = "new" | "presented" | "pending_confirmation" | "scheduled" | "accepted" | "snoozed" | "dismissed" | "acted" | "expired";

export interface AgentProactiveOpportunity {
  id: string;
  scope: string | null;
  taskId: string | null;
  category: ProactiveCategory;
  title: string;
  explanation: string;
  suggestedAction: string;
  sourceRefs: string[];
  confidence: number;
  impact: number;
  urgency: number;
  rankScore: number;
  status: AgentProactiveStatus;
  dedupeKey: string;
  payload: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  dueAt: number | null;
  snoozedUntil: number | null;
  lastPresentedAt: number | null;
}

export interface AgentMemoryCandidate {
  id: string;
  scope: string | null;
  taskId: string | null;
  sessionId: string | null;
  category: string;
  strength: "explicit" | "strong_signal" | "repeated_correction";
  statement: string;
  status: ProactiveCandidateStatus;
  sourceRef: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  acceptedNoteId: string | null;
}

export interface AgentProactiveSettings {
  enabled: boolean;
  quietMode: boolean;
  maxPerDay: number;
  cooldownHours: number;
  categories: Record<ProactiveCategory, boolean>;
}
export type AgentProactiveSettingsPatch = Omit<Partial<AgentProactiveSettings>, "categories"> & {
  categories?: Partial<Record<ProactiveCategory, boolean>>;
};
export interface AgentWorkspaceSnapshot {
  tasks: AgentTask[];
  scheduleRunTasks: AgentTask[];
  activeTaskId: string;
  workspaces: AgentWorkspaceSummary[];
  experts: AgentExpert[];
  schedules: AgentSchedule[];
  scheduleRuns: AgentScheduleRun[];
  preferences: AgentWorkspacePreferences;
  proactiveOpportunities?: AgentProactiveOpportunity[];
  memoryCandidates?: AgentMemoryCandidate[];
  proactiveSettings?: AgentProactiveSettings;
}

export interface WorkspaceProject { path: string | null; name: string | null; }
export interface WorkspaceDocument { version: 2; root: import("./workspace-document").WorkspaceDocument["root"]; tabGroups: import("./workspace-document").WorkspaceTabGroup[]; floating: import("./workspace-document").FloatingPanelRoot[]; activePanelId: string; }

export interface PluginRuntimeCapabilities { hookEvents: string[]; mcpServers: string[]; lspServers: string[]; scriptFiles: number; mods: boolean; }
export interface PluginSummary {
  id: string; name: string; version: string; description?: string;
  skills: string[]; commands: string[]; agents: string[];
  inlineCommands: Array<{ name: string; content: string }>;
  enabled: boolean; runtimeApproved: boolean; runtime: PluginRuntimeCapabilities;
}

export type McpServerConfig =
  | { id: string; transport: "stdio"; enabled: boolean; description?: string; command: string; args: string[]; env: Record<string, string>; cwd?: string; timeout?: number }
  | { id: string; transport: "http"; enabled: boolean; description?: string; url: string; headers: Record<string, string>; timeout?: number };
export interface AgentSkillSummary { id: string; name: string; description: string; enabled: boolean; }

export type OneDriveAccessMode = "read-only" | "full";
export interface OneDriveStatus {
  configured: boolean;
  connected: boolean;
  clientId: string;
  accessMode: OneDriveAccessMode;
  account: string | null;
  rootFolderId: string;
  rootFolderName: string;
}
export interface OneDriveEntry {
  id: string;
  name: string;
  path: string;
  isFolder: boolean;
  size: number | null;
  modifiedAt: string | null;
  webUrl: string | null;
}
export interface OneDriveFolderListing {
  currentFolderId: string;
  currentFolderName: string;
  currentPath: string;
  entries: OneDriveEntry[];
}

export interface AgentTraceQuery { sessionId?: string; traceId?: string; type?: string; limit?: number; }

/** Bump when the preload surface changes incompatibly; the renderer refuses to run against a mismatched preload instead of silently degrading. */
export const BROWSER_API_VERSION = 1;

export interface BrowserApi {
  readonly browserApiVersion: typeof BROWSER_API_VERSION;
  getOneDriveStatus(): Promise<OneDriveStatus>;
  connectOneDrive(input: { clientId: string; accessMode: OneDriveAccessMode }): Promise<OneDriveStatus>;
  setOneDriveAccessMode(mode: OneDriveAccessMode): Promise<OneDriveStatus>;
  disconnectOneDrive(): Promise<OneDriveStatus>;
  listOneDriveFiles(path?: string): Promise<OneDriveFolderListing>;
  setOneDriveWorkspaceRoot(input: { folderId: string; folderName: string }): Promise<OneDriveStatus>;
  getWorkspaceProject(): Promise<WorkspaceProject>;
  selectWorkspace(): Promise<WorkspaceProject | null>;
  clearWorkspace(): Promise<WorkspaceProject>;
  onWorkspaceProjectUpdated(listener: (workspace: WorkspaceProject) => void): () => void;
  getAgentWorkspaceSnapshot(): Promise<AgentWorkspaceSnapshot>;
  onAgentWorkspaceUpdated(listener: (snapshot: AgentWorkspaceSnapshot) => void): () => void;
  createAgentTask(input?: { title?: string; workspacePath?: string | null; expertId?: string | null }): Promise<AgentTask>;
  activateAgentTask(taskId: string): Promise<AgentTask>;
  setAgentTaskExpert(taskId: string, expertId: string | null): Promise<AgentTask>;
  agentAddWorkspace(): Promise<AgentTask | null>;
  saveAgentExpert(expert: Omit<AgentExpert, "createdAt" | "updatedAt"> & Partial<Pick<AgentExpert, "createdAt" | "updatedAt">>): Promise<AgentExpert[]>;
  deleteAgentExpert(id: string): Promise<AgentExpert[]>;
  saveAgentSchedule(schedule: Omit<AgentSchedule, "createdAt" | "updatedAt"> & Partial<Pick<AgentSchedule, "createdAt" | "updatedAt">>): Promise<AgentSchedule[]>;
  deleteAgentSchedule(id: string): Promise<AgentSchedule[]>;
  runAgentScheduleNow(id: string): Promise<void>;
  openAgentScheduleBrowser(id: string): Promise<void>;
  resetAgentScheduleBrowser(id: string): Promise<void>;
  agentProactiveFeedback(taskId: string, opportunityId: string, action: ProactiveFeedbackAction): Promise<{ noteId?: string }>;
  agentMemoryCandidateFeedback(taskId: string, candidateId: string, action: "accept" | "reject"): Promise<{ noteId?: string }>;
  agentProactiveSaveSettings(settings: AgentProactiveSettingsPatch): Promise<AgentProactiveSettings>;
  saveAgentWorkspacePreferences(preferences: AgentWorkspacePreferences): Promise<AgentWorkspacePreferences>;
  getWorkspaceDocument(): Promise<WorkspaceDocument>;
  saveWorkspaceDocument(document: WorkspaceDocument): Promise<WorkspaceDocument>;
  floatAgentPanel(): Promise<void>;
  redockAgentPanel(position?: "left" | "right" | "top" | "bottom"): Promise<void>;
  toggleSnapshot(): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  openInChrome(url: string): Promise<"chrome" | "default">;
  onSnapshotState(listener: (active: boolean) => void): () => void;
  getState(): Promise<BrowserState>;
  createTab(url?: string): Promise<string>;
  activateTab(id: string): Promise<void>;
  closeTab(id: string): Promise<void>;
  navigate(id: string, url: string): Promise<void>;
  goBack(id: string): Promise<void>;
  goForward(id: string): Promise<void>;
  reload(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  setContentBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  onToggleAgent(listener: () => void): () => void;
  copilotStatus(): Promise<{ status: string; message?: string; provider: AgentProvider }>;
  openAgentSettings(): Promise<void>;
  openSessionExplorer(): Promise<void>;
  agentDataGetDirectory(): Promise<string>;
  agentDataSelectDirectory(): Promise<string>;
  agentTraceListSessions(): Promise<AgentTraceSession[]>;
  agentTraceListSessionItems(sessionId: string): Promise<AgentSessionItem[]>;
  agentTraceQuery(query?: AgentTraceQuery): Promise<AgentTraceEvent[]>;
  pluginList(): Promise<PluginSummary[]>;
  pluginImport(): Promise<PluginSummary | null>;
  pluginSetEnabled(id: string, enabled: boolean): Promise<PluginSummary[]>;
  pluginSetRuntimeApproved(id: string, approved: boolean): Promise<PluginSummary[]>;
  pluginRemove(id: string): Promise<PluginSummary[]>;
  pluginExport(id: string): Promise<string | null>;
  agentMcpList(): Promise<McpServerConfig[]>;
  agentMcpSave(server: McpServerConfig): Promise<McpServerConfig[]>;
  agentMcpSetEnabled(id: string, enabled: boolean): Promise<McpServerConfig[]>;
  agentMcpRemove(id: string): Promise<McpServerConfig[]>;
  agentSkillList(): Promise<AgentSkillSummary[]>;
  agentSkillImport(): Promise<AgentSkillSummary | null>;
  agentSkillImportZip(): Promise<AgentSkillSummary | null>;
  agentSkillInstallSample(): Promise<AgentSkillSummary>;
  agentSkillSetEnabled(id: string, enabled: boolean): Promise<AgentSkillSummary[]>;
  agentSkillRemove(id: string): Promise<AgentSkillSummary[]>;
  agentGetSettings(): Promise<AgentSettings>;
  agentGetCapabilities(): Promise<{ devMode: boolean; providers: AgentProvider[] }>;
  agentInspectModels(provider: AgentProvider): Promise<AgentModelInfo[]>;
  onAgentSettingsUpdated(listener: (settings: AgentSettings) => void): () => void;
  agentSaveSettings(settings: AgentSettings): Promise<AgentSettings>;
  agentPickFiles(): Promise<string[]>;
  copilotSend(prompt: string, history?: AgentChatMessage[], taskId?: string, attachments?: string[]): Promise<void>;
  agentA2uiMessage(message: RendererToAgentMessage, taskId: string): Promise<void>;
  agentA2uiRegisterSurfaces(taskId: string, surfaceIds: string[]): Promise<void>;
  agentMemorySetPinned(taskId: string, noteId: string, pinned: boolean): Promise<AgentMemoryNoteView>;
  agentMemoryArchiveNote(taskId: string, noteId: string): Promise<void>;
  agentMemoryGetSnapshot(taskId: string): Promise<AgentMemorySnapshot>;
  agentMemoryGetDreamRun(taskId: string, runId: string): Promise<AgentMemoryDreamRunDetail>;
  agentMemoryAbandonDreaming(taskId: string, runId: string, reason: string): Promise<void>;
  agentMemoryRollbackDreaming(taskId: string, runId: string, reason: string): Promise<void>;
  agentMemorySaveDreamSchedule(taskId: string, schedule: { enabled: boolean; intervalMinutes: number }): Promise<AgentMemoryDreamSchedule>;
  agentMemoryReindexEmbeddings(taskId: string, limit?: number): Promise<{ enabled: boolean; indexed: number; remaining: number; total?: number; model?: string; warning?: string; message?: string }>;
  agentMemoryCheckEmbedding(config: { provider: "ollama"; baseUrl: string; model: string }): Promise<{ available: boolean; model: string; dimensions: number }>;
  agentMemoryRecordExternalSources(taskId: string, input: { noteId: string; baseVersion: number; sources: Array<{ sourceRef: string; url: string; publisher: string; publishedAt?: string | null }>; note: string }): Promise<AgentMemoryNoteView>;
  agentMemoryConfirmExternalVerification(taskId: string, noteId: string, baseVersion: number): Promise<AgentMemoryNoteView>;
  copilotCancel(): Promise<void>;
  agentLoadSession(taskId?: string): Promise<AgentSessionItem[]>;
  agentSaveSession(items: AgentSessionItem[], taskId?: string): Promise<void>;
  agentClearSession(taskId?: string): Promise<void>;
  agentWorkspaceListFiles(workspacePath: string): Promise<string[]>;
  agentWorkspaceReadFile(workspacePath: string, relativePath: string): Promise<string>;
  onCopilotEvent(listener: (event: CopilotEvent) => void): () => void;
  findInPage(id: string, text: string): Promise<void>;
  stopFindInPage(id: string): Promise<void>;
  onState(listener: (state: BrowserState) => void): () => void;
  onDownload(listener: (event: BrowserDownloadEvent) => void): () => void;
  onFocusAddress(listener: () => void): () => void;
  onFindRequested(listener: () => void): () => void;
}