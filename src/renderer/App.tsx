import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { AgentWorkspacePreferences, AgentWorkspaceSnapshot, BrowserDownloadEvent, BrowserState, BrowserTabState, WorkspaceDocument } from "../shared/types";
import { activateWorkspaceTab, createWorkspaceTabGroup, DEFAULT_WORKSPACE_DOCUMENT, getWorkspacePanelLayout, setWorkspacePanelDockPosition, setWorkspacePanelShare, setWorkspacePanelVisibility, ungroupWorkspacePanel } from "../shared/workspace-document";
import AgentPanel from "./AgentPanel";
import PureAgentWorkspace from "./PureAgentWorkspace";
import { Button, message } from "antd";
import { RobotOutlined } from "@ant-design/icons";
import { safeFaviconUrl } from "./tab-title";

const EMPTY_STATE: BrowserState = { tabs: [], activeTabId: null };
const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);

function displayTitle(tab: BrowserTabState): string {
  if (tab.title && tab.title.trim()) return tab.title.trim();
  if (tab.url === "about:blank") return "New tab";
  try {
    return new URL(tab.url).hostname || tab.url;
  } catch {
    return tab.url || "New tab";
  }
}

function App() {
  const isFloatingAgentWindow = new URLSearchParams(window.location.search).get("agent-panel") === "1";
  const [browserState, setBrowserState] = useState<BrowserState>(EMPTY_STATE);
  const [address, setAddress] = useState("");
  const [showFind, setShowFind] = useState(false);
  const [findText, setFindText] = useState("");
  const [latestDownload, setLatestDownload] = useState<BrowserDownloadEvent | null>(null);
  const [agentWidth, setAgentWidth] = useState(390);
  const [workspaceDocument, setWorkspaceDocument] = useState<WorkspaceDocument>(DEFAULT_WORKSPACE_DOCUMENT);
  const [agentWorkspacePreferences, setAgentWorkspacePreferences] = useState<AgentWorkspacePreferences | null>(null);
  const [activeAgentTaskId, setActiveAgentTaskId] = useState<string | undefined>(undefined);
  const [chromeHeight, setChromeHeight] = useState(91);
  const [dockDragActive, setDockDragActive] = useState(false);
  const splitterDrag = useRef<{ startCoordinate: number; startWidth: number; width: number } | null>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const browserWorkspaceRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);

  const workspaceGroup = useMemo(() => workspaceDocument.tabGroups.find((group) => group.panelIds.includes("browser") && group.panelIds.includes("agent")) ?? null, [workspaceDocument]);
  const groupedWorkspace = Boolean(workspaceGroup);
  const activeWorkspacePanel = workspaceDocument.activePanelId;
  const agentPanelLayout = useMemo(() => getWorkspacePanelLayout(workspaceDocument, "agent", "browser"), [workspaceDocument]);
  const agentOpen = agentPanelLayout.visible;
  const agentPosition = agentPanelLayout.position ?? "right";

  const activeTab = useMemo(
    () => browserState.tabs.find((tab) => tab.id === browserState.activeTabId) ?? null,
    [browserState],
  );

  useEffect(() => {
    let cancelled = false;
    void window.browser.getWorkspaceDocument().then((document) => {
      if (!cancelled) setWorkspaceDocument(document);
    }).catch((error: unknown) => console.error("Unable to load workspace document", error));
    const unsubscribeState = window.browser.onState(setBrowserState);
    const unsubscribeFocus = window.browser.onFocusAddress(() => {
      addressRef.current?.focus();
      addressRef.current?.select();
    });
    const unsubscribeFind = window.browser.onFindRequested(() => {
      setShowFind(true);
      window.setTimeout(() => findRef.current?.focus(), 0);
    });
    const unsubscribeDownload = window.browser.onDownload(setLatestDownload);
    let receivedWorkspaceUpdate = false;
    const applyAgentWorkspaceSnapshot = (snapshot: AgentWorkspaceSnapshot) => {
      if (cancelled) return;
      receivedWorkspaceUpdate = true;
      setAgentWorkspacePreferences(snapshot.preferences);
      setActiveAgentTaskId(snapshot.activeTaskId || undefined);
    };
    const unsubscribeAgentWorkspace = window.browser.onAgentWorkspaceUpdated(applyAgentWorkspaceSnapshot);
    void window.browser.getAgentWorkspaceSnapshot().then((snapshot) => {
      // A live update may win the race with the initial snapshot request.
      if (!receivedWorkspaceUpdate) applyAgentWorkspaceSnapshot(snapshot);
    }).catch((error: unknown) => console.error("Unable to load Agent workspace snapshot", error));
    const unsubscribeAgentToggle = window.browser.onToggleAgent(() => {
      void window.browser.getWorkspaceDocument().then(async (document) => {
        const group = document.tabGroups.find((item) => item.panelIds.includes("browser") && item.panelIds.includes("agent"));
        if (group) {
          const target = document.activePanelId === "agent" ? "browser" : "agent";
          const next = activateWorkspaceTab(document, group.id, target);
          const visible = setWorkspacePanelVisibility(setWorkspacePanelVisibility(next, "browser", target === "browser"), "agent", target === "agent");
          const saved = await window.browser.saveWorkspaceDocument(visible);
          if (!cancelled) setWorkspaceDocument(saved);
          return;
        }
        const layout = getWorkspacePanelLayout(document, "agent", "browser");
        if (!layout.visible) {
          await window.browser.redockAgentPanel();
          const docked = await window.browser.getWorkspaceDocument();
          if (!cancelled) setWorkspaceDocument(docked);
          return;
        }
        const hidden = await window.browser.saveWorkspaceDocument(
          setWorkspacePanelVisibility(document, "agent", false),
        );
        if (!cancelled) setWorkspaceDocument(hidden);
      }).catch((error: unknown) => console.error("Unable to toggle Agent panel", error));
    });

    void window.browser.getState().then((state) => {
      if (!cancelled) setBrowserState(state);
    }).catch((error: unknown) => {
      console.error("Unable to load browser state", error);
    });

    return () => {
      cancelled = true;
      unsubscribeState();
      unsubscribeFocus();
      unsubscribeFind();
      unsubscribeDownload();
      unsubscribeAgentWorkspace();
      unsubscribeAgentToggle();
    };
  }, []);

  useEffect(() => {
    setAddress(activeTab?.url ?? "");
  }, [activeTab?.id, activeTab?.url]);

  useEffect(() => {
    const syncAgentWidth = () => {
      if (agentPanelLayout.share === null) return;
      const available = Math.max(1, (agentPosition === "left" || agentPosition === "right" ? window.innerWidth : window.innerHeight) - 6);
      setAgentWidth(Math.max(280, Math.min(720, Math.round(available * agentPanelLayout.share))));
    };
    syncAgentWidth();
    window.addEventListener("resize", syncAgentWidth);
    return () => window.removeEventListener("resize", syncAgentWidth);
  }, [agentPanelLayout.share, agentPosition]);

  useEffect(() => {
    const chrome = chromeRef.current;
    const browserWorkspace = browserWorkspaceRef.current;
    if (!chrome || !browserWorkspace) return;

    const updateBounds = () => {
      const workspaceBounds = browserWorkspace.getBoundingClientRect();
      const chromeBounds = chrome.getBoundingClientRect();
      const nextChromeHeight = Math.ceil(chromeBounds.height);
      setChromeHeight(nextChromeHeight);
      const y = Math.max(0, Math.floor(chromeBounds.bottom));
      window.browser.setContentBounds({
        x: Math.max(0, Math.floor(workspaceBounds.left)),
        y,
        width: Math.max(0, Math.floor(workspaceBounds.width)),
        height: Math.max(0, Math.floor(workspaceBounds.bottom - y)),
      });
    };

    const observer = new ResizeObserver(updateBounds);
    observer.observe(chrome);
    observer.observe(browserWorkspace);
    window.addEventListener("resize", updateBounds);
    updateBounds();

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateBounds);
      window.browser.setContentBounds({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [agentOpen, agentPosition, groupedWorkspace, activeWorkspacePanel, agentWorkspacePreferences?.mode]);

  useEffect(() => {
    if (showFind) {
      findRef.current?.focus();
      findRef.current?.select();
    }
  }, [showFind]);

  const createTab = useCallback(() => {
    void window.browser.createTab();
  }, []);

  const navigate = useCallback(() => {
    if (!activeTab || !address.trim()) return;
    void window.browser.navigate(activeTab.id, address.trim());
    addressRef.current?.blur();
  }, [activeTab, address]);

  const closeFind = useCallback(() => {
    if (activeTab) void window.browser.stopFindInPage(activeTab.id);
    setShowFind(false);
    setFindText("");
  }, [activeTab]);

  const runFind = useCallback((value: string) => {
    setFindText(value);
    if (activeTab && value.trim()) {
      void window.browser.findInPage(activeTab.id, value);
    }
  }, [activeTab]);

  const isSecure = activeTab?.url.startsWith("https://") ?? false;

  const switchToPureAgent = async () => {
    try {
      const current = agentWorkspacePreferences ?? (await window.browser.getAgentWorkspaceSnapshot()).preferences;
      await window.browser.saveAgentWorkspacePreferences({ ...current, mode: "pure" });
    } catch (error) {
      console.error("Unable to switch to Pure Agent mode", error);
    }
  };

  const persistWorkspaceDocument = async (next: WorkspaceDocument) => {
    try {
      const saved = await window.browser.saveWorkspaceDocument(next);
      setWorkspaceDocument(saved);
    } catch (error) { console.error("Unable to save workspace document", error); }
  };
  const groupAgentWithBrowser = (activePanel: "browser" | "agent" = "browser") => {
    const grouped = createWorkspaceTabGroup(workspaceDocument, "browser-agent-tabs", ["browser", "agent"], activePanel);
    const visibleDocument = setWorkspacePanelVisibility(setWorkspacePanelVisibility(grouped, "browser", activePanel === "browser"), "agent", activePanel === "agent");
    void persistWorkspaceDocument(visibleDocument);
  };
  const activateWorkspacePanel = (panelId: "browser" | "agent") => {
    if (!workspaceGroup) return;
    const next = activateWorkspaceTab(workspaceDocument, workspaceGroup.id, panelId);
    const visibleDocument = setWorkspacePanelVisibility(setWorkspacePanelVisibility(next, "browser", panelId === "browser"), "agent", panelId === "agent");
    void persistWorkspaceDocument(visibleDocument);
  };
  const splitAgentFromBrowser = () => {
    if (!workspaceGroup) return;
    const next = ungroupWorkspacePanel(workspaceDocument, workspaceGroup.id, "agent");
    const visibleDocument = setWorkspacePanelVisibility(setWorkspacePanelVisibility(next, "browser", true), "agent", true);
    void persistWorkspaceDocument(visibleDocument);
  };

  const saveAgentPanelWidth = (width: number) => {
    const available = Math.max(1, (agentPosition === "left" || agentPosition === "right" ? window.innerWidth : window.innerHeight) - 6);
    const next = setWorkspacePanelShare(workspaceDocument, "agent", "browser", width / available);
    void persistWorkspaceDocument(next);
  };
  const dockAgentPanel = (position: "left" | "right" | "top" | "bottom") => {
    let next = workspaceDocument;
    const group = next.tabGroups.find((item) => item.panelIds.includes("browser") && item.panelIds.includes("agent"));
    if (group) next = ungroupWorkspacePanel(next, group.id, "agent");
    next = setWorkspacePanelVisibility(setWorkspacePanelVisibility(next, "browser", true), "agent", true);
    next = setWorkspacePanelDockPosition(next, "agent", "browser", position);
    void persistWorkspaceDocument(next);
  };
  const onSplitterPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const coordinate = agentPosition === "left" || agentPosition === "right" ? event.clientX : event.clientY;
    splitterDrag.current = { startCoordinate: coordinate, startWidth: agentWidth, width: agentWidth };
  };
  const onSplitterPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = splitterDrag.current;
    if (!drag) return;
    const coordinate = agentPosition === "left" || agentPosition === "right" ? event.clientX : event.clientY;
    const delta = agentPosition === "left" || agentPosition === "top" ? coordinate - drag.startCoordinate : drag.startCoordinate - coordinate;
    const next = Math.max(280, Math.min(720, drag.startWidth + delta));
    if (next !== drag.width) { drag.width = next; setAgentWidth(next); }
  };
  const onSplitterPointerUp = () => {
    const drag = splitterDrag.current;
    if (!drag) return;
    splitterDrag.current = null;
    saveAgentPanelWidth(drag.width);
  };

  const horizontalDock = agentPosition === "left" || agentPosition === "right";
  const agentFirst = agentPosition === "left" || agentPosition === "top";
  const shellStyle = groupedWorkspace ? { gridTemplateColumns: "minmax(0, 1fr)" } : agentOpen ? horizontalDock
    ? { gridTemplateColumns: agentFirst ? `${agentWidth}px 6px minmax(0, 1fr)` : `minmax(0, 1fr) 6px ${agentWidth}px`, gridTemplateRows: "minmax(0, 1fr)" }
    : { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: agentFirst ? `${agentWidth}px 6px minmax(0, 1fr)` : `minmax(0, 1fr) 6px ${agentWidth}px` }
    : { gridTemplateColumns: "minmax(0, 1fr)" };
  const browserPlacement = groupedWorkspace ? { gridColumn: 1, gridRow: 1 } : agentOpen && !horizontalDock ? { gridRow: agentFirst ? 3 : 1, gridColumn: 1 } : agentOpen && agentFirst ? { gridColumn: 3, gridRow: 1 } : { gridColumn: 1, gridRow: 1 };
  const splitterPlacement = agentOpen && !groupedWorkspace && !horizontalDock ? { gridRow: 2, gridColumn: 1 } : agentOpen && !groupedWorkspace ? { gridColumn: 2, gridRow: 1 } : { gridColumn: 2, gridRow: 1 };
  const agentPlacement = agentOpen && !groupedWorkspace && !horizontalDock ? { gridRow: agentFirst ? 1 : 3, gridColumn: 1 } : agentOpen && !groupedWorkspace && agentFirst ? { gridColumn: 1, gridRow: 1 } : { gridColumn: 3, gridRow: 1 };
  if (isFloatingAgentWindow) {
    return <div className="agent-floating-root"><AgentPanel taskId={activeAgentTaskId} onClose={() => { void window.browser.redockAgentPanel(); }} onDock={(position) => { void window.browser.redockAgentPanel(position); }} /></div>;
  }
  if (agentWorkspacePreferences?.mode === "pure") {
    return <PureAgentWorkspace browserState={browserState} />;
  }

  return (
    <div className={"app-shell" + (IS_MAC ? " is-mac" : "") + (agentOpen && !groupedWorkspace ? " agent-open" : "") + (groupedWorkspace ? " agent-grouped" : "")} data-agent-position={agentPosition} style={shellStyle}>
      <div className="browser-workspace" ref={browserWorkspaceRef} style={browserPlacement}>
      <div className={"browser-chrome" + (IS_MAC ? " is-mac" : "")} ref={chromeRef}>
        <div className="tab-strip">
          <div className="tabs" role="list" aria-label="浏览器标签">
            {browserState.tabs.map((tab) => (
              <div className={"tab" + (tab.id === browserState.activeTabId ? " active" : "")}
                key={tab.id} role="listitem">
                <button type="button" className="tab-activate" title={displayTitle(tab)}
                  aria-label={"切换到 " + displayTitle(tab)}
                  aria-current={tab.id === browserState.activeTabId ? "page" : undefined}
                  onClick={() => void window.browser.activateTab(tab.id)}>
                  <span className="tab-favicon">
                    {safeFaviconUrl(tab.favicon) ? <img src={safeFaviconUrl(tab.favicon)} alt="" /> : <span className="globe-mark">◎</span>}
                  </span>
                  <span className="tab-title">{displayTitle(tab)}</span>
                  {tab.isLoading && <span className="tab-loading" aria-label="加载中" />}
                </button>
                <button className="tab-close" type="button"
                  aria-label={"关闭 " + displayTitle(tab)} title={"关闭 " + displayTitle(tab)}
                  onClick={() => void window.browser.closeTab(tab.id)}>×</button>
              </div>
            ))}
          </div>
          <button className="new-tab-button" type="button" aria-label="New tab" title="New tab" onClick={createTab}>
            +
          </button>
          {!agentOpen && !groupedWorkspace && <button className="agent-launch-button" type="button"
            aria-label="打开 Agent 面板" title="打开 Agent 面板"
            onClick={() => { void window.browser.redockAgentPanel(); }}>
            <RobotOutlined />
          </button>}
        </div>

        <div className="toolbar">
          <div className="navigation-controls">
            <button className="toolbar-button" type="button" aria-label="Go back" title="Back"
              disabled={!activeTab?.canGoBack}
              onClick={() => activeTab && void window.browser.goBack(activeTab.id)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18 9 12l6-6" /></svg>
            </button>
            <button className="toolbar-button" type="button" aria-label="Go forward" title="Forward"
              disabled={!activeTab?.canGoForward}
              onClick={() => activeTab && void window.browser.goForward(activeTab.id)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
            </button>
            <button className="toolbar-button" type="button"
              aria-label={activeTab?.isLoading ? "Stop loading" : "Reload"}
              title={activeTab?.isLoading ? "Stop" : "Reload"}
              onClick={() => {
                if (!activeTab) return;
                if (activeTab.isLoading) void window.browser.stop(activeTab.id);
                else void window.browser.reload(activeTab.id);
              }}>
              {activeTab?.isLoading
                ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10v10H7z" /></svg>
                : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0 1 4M20 4v7h-7" /></svg>}
            </button>
            <button className="toolbar-button home-button" type="button" aria-label="Home" title="Open home page"
              onClick={() => activeTab && void window.browser.navigate(activeTab.id, "https://www.google.com/")}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z" /></svg>
            </button>
          </div>

          <form className="address-form" onSubmit={(event) => {
            event.preventDefault();
            navigate();
          }}>
            <span className={"address-security" + (isSecure ? " secure" : "")} aria-hidden="true">
              {isSecure ? "⌑" : "○"}
            </span>
            <input
              ref={addressRef}
              className="address-input"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              placeholder="Search or enter a web address"
              aria-label="Search or enter a web address"
              spellCheck={false}
            />
            {address && (
              <button className="address-clear" type="button" aria-label="Clear address" onClick={() => {
                setAddress("");
                addressRef.current?.focus();
              }}>×</button>
            )}
          </form>

          <div className="toolbar-actions">
            {groupedWorkspace && <div className="workspace-tab-group">
              <Button size="small" type={activeWorkspacePanel === "browser" ? "primary" : "text"} onClick={() => activateWorkspacePanel("browser")}>Browser</Button>
              <Button size="small" type={activeWorkspacePanel === "agent" ? "primary" : "text"} onClick={() => activateWorkspacePanel("agent")}>Agent</Button>
              <Button size="small" type="text" onClick={splitAgentFromBrowser}>Split</Button>
            </div>}
            <button className="toolbar-button" type="button"
              aria-label="用 Google Chrome 打开当前网页"
              title="用已安装的 Google Chrome 打开当前网页；未检测到时使用系统默认浏览器"
              disabled={!activeTab || !/^https?:\/\//i.test(activeTab.url)}
              onClick={() => {
                if (!activeTab) return;
                void window.browser.openInChrome(activeTab.url)
                  .then(target => message.success(target === "chrome" ? "已在 Google Chrome 中打开。" : "未检测到 Google Chrome，已使用系统默认浏览器。"))
                  .catch(error => message.error(error instanceof Error ? error.message : String(error)));
              }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" /></svg>
            </button>
            <button className="toolbar-button download-button" type="button"
              aria-label="Dismiss recent download status"
              title={latestDownload ? latestDownload.fileName : "Downloads"}
              onClick={() => setLatestDownload(null)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 19h16" /></svg>
              {latestDownload && <span className="download-dot" />}
            </button>
            <div className="profile-mark" title="Browser profile">A</div>
          </div>
        </div>
        {dockDragActive && <div className="workspace-dock-targets" onDragOver={(event) => event.preventDefault()}>
          {(["left", "right", "top", "bottom"] as const).map((position) => <button key={position} className={"dock-" + position} type="button" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer.getData("text/plain") !== "agent-panel") return; setDockDragActive(false); dockAgentPanel(position); }}>{position}</button>)}
        </div>}

        {showFind && (
          <div className="find-bar">
            <input
              ref={findRef}
              value={findText}
              onChange={(event) => runFind(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") closeFind();
                if (event.key === "Enter" && activeTab && findText.trim()) {
                  void window.browser.findInPage(activeTab.id, findText);
                }
              }}
              placeholder="Find in page"
              aria-label="Find in page"
            />
            <button type="button" onClick={() => activeTab && void window.browser.findInPage(activeTab.id, findText)}>Find next</button>
            <button type="button" className="find-close" aria-label="Close find" onClick={closeFind}>×</button>
          </div>
        )}

        {latestDownload && (
          <div className="download-status" role="status">
            <span className="download-status-name">{latestDownload.fileName}</span>
            <span>
              {latestDownload.status === "completed"
                ? "Download complete"
                : latestDownload.status === "cancelled"
                  ? "Download cancelled"
                  : latestDownload.totalBytes > 0
                    ? Math.round((latestDownload.receivedBytes / latestDownload.totalBytes) * 100) + "%"
                    : "Downloading"}
            </span>
            <button type="button" aria-label="Dismiss download status" onClick={() => setLatestDownload(null)}>×</button>
          </div>
        )}
      </div>
      </div>
      {agentOpen && !groupedWorkspace && <div className={"workspace-splitter" + (horizontalDock ? " vertical" : " horizontal")} style={splitterPlacement} role="separator" aria-orientation={horizontalDock ? "vertical" : "horizontal"} aria-label="调整 Agent 面板宽度" aria-valuemin={280} aria-valuemax={720} aria-valuenow={agentWidth} tabIndex={0}
        onPointerDown={onSplitterPointerDown} onPointerMove={onSplitterPointerMove} onPointerUp={onSplitterPointerUp} onPointerCancel={onSplitterPointerUp}
        onKeyDown={(event) => { const keys = horizontalDock ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]; if (keys.includes(event.key)) { event.preventDefault(); const increase = agentPosition === "left" || agentPosition === "top" ? (event.key === "ArrowRight" || event.key === "ArrowDown") : (event.key === "ArrowLeft" || event.key === "ArrowUp"); const next = Math.max(280, Math.min(720, agentWidth + (increase ? 16 : -16))); setAgentWidth(next); saveAgentPanelWidth(next); } }} />}
      {agentOpen && !groupedWorkspace && <div className="agent-panel-slot" style={agentPlacement}><AgentPanel
        taskId={activeAgentTaskId}
        onClose={() => { void persistWorkspaceDocument(setWorkspacePanelVisibility(workspaceDocument, "agent", false)); }}
        onFloat={() => { void window.browser.floatAgentPanel(); }}
        onDragState={setDockDragActive}
        onModeChange={() => void switchToPureAgent()}
        onMaximize={() => groupAgentWithBrowser("agent")}
        onDock={dockAgentPanel}
      /></div>}
      {groupedWorkspace && activeWorkspacePanel === "agent" && <div className="agent-group-content" style={{ top: chromeHeight }}><AgentPanel taskId={activeAgentTaskId} onClose={() => activateWorkspacePanel("browser")} onFloat={() => { void window.browser.floatAgentPanel(); }} onDragState={setDockDragActive} onModeChange={() => void switchToPureAgent()} onRestore={splitAgentFromBrowser} onDock={dockAgentPanel} /></div>}
    </div>
  );
}

export default App;