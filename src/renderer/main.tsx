import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Alert, ConfigProvider, App as AntApp } from "antd";
import { XProvider } from "@ant-design/x";
import ErrorBoundary from "./ErrorBoundary";
import { BROWSER_API_VERSION } from "../shared/types";
import "./styles.css";

// Only the selected window's component tree is fetched; the other two stay
// out of the initial bundle and are loaded on demand.
const App = lazy(() => import("./App"));
const AgentSettingsWindow = lazy(() => import("./AgentSettingsWindow"));
const SessionExplorerWindow = lazy(() => import("./SessionExplorerWindow"));

function WindowRoot() {
  const params = new URLSearchParams(window.location.search);
  if (params.has("agent-settings")) return <AgentSettingsWindow />;
  if (params.has("session-explorer")) return <SessionExplorerWindow />;
  return <App />;
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("Root element was not found");
}

const apiVersionMatches = window.browser?.browserApiVersion === BROWSER_API_VERSION;

createRoot(root).render(
  <React.StrictMode>
    <ConfigProvider theme={{ token: { colorPrimary: "#1677ff", borderRadius: 8, fontSize: 13 } }}>
      <AntApp><XProvider>
        <ErrorBoundary title="窗口渲染失败">
          {apiVersionMatches
            ? <Suspense fallback={<div style={{ display: "grid", placeItems: "center", height: "100%", color: "#87909d", fontSize: 13 }}>正在加载…</div>}><WindowRoot /></Suspense>
            : <div style={{ padding: 24 }}><Alert type="error" showIcon message="客户端版本不匹配"
              description={`渲染层需要预加载 API v${BROWSER_API_VERSION}，当前窗口提供的是 ${String(window.browser?.browserApiVersion)}。请完全退出应用后重新启动；不要仅刷新窗口。`} /></div>}
        </ErrorBoundary>
      </XProvider></AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
