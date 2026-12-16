import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Empty, Space, Tag, Typography } from "antd";
import { A2uiSurface } from "@a2ui/react";
import { injectStyles } from "@a2ui/react/styles";
import { MessageProcessor } from "@a2ui/web_core";
import type { SurfaceModel } from "@a2ui/web_core";
import type { ReactCatalogComponent } from "@a2ui/react";
import type { AgentToRendererMessage } from "@a2ui/agent";
import type { RendererToAgentAction, RendererToAgentMessage } from "../../shared/types";
import ErrorBoundary from "../ErrorBoundary";
import { financeRendererCatalog } from "./finance-renderer-catalog";

export const MAX_A2UI_V1_MESSAGE_BYTES = 1_000_000;
export const MAX_A2UI_V1_MESSAGES = 100;

export interface A2UIV1CanvasProps {
  taskId?: string;
  messages: string[];
  onRendererMessage?: (message: RendererToAgentMessage) => void;
  title?: string;
}

export default function A2UIV1Canvas({ taskId, messages, onRendererMessage, title = "交互式分析" }: A2UIV1CanvasProps) {
  const [surfaces, setSurfaces] = useState<Array<SurfaceModel<ReactCatalogComponent>>>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const onRendererMessageRef = useRef(onRendererMessage);
  const processedCount = useRef(0);

  useEffect(() => {
    onRendererMessageRef.current = onRendererMessage;
  }, [onRendererMessage]);

  // A processor owns its Surface model and action callbacks. Replacing it via
  // state (instead of a generation state inside useMemo) keeps the render
  // phase pure and makes disposal follow React's effect lifecycle.
  const createProcessor = useCallback(() => new MessageProcessor<ReactCatalogComponent>(
    [financeRendererCatalog],
    (action) => {
      onRendererMessageRef.current?.({
        version: "1.0",
        action: action as unknown as RendererToAgentAction,
      });
    },
    {
      version: "1.0",
      errorHandler: (error) => {
        setErrors(current => [...current.slice(-4), error.error?.message ?? "A2UI 1.0 渲染失败"]);
      },
    },
  ), []);
  const [processor, setProcessor] = useState(createProcessor);

  const refreshSurfaces = useCallback(() => {
    const nextSurfaces = [...processor.model.surfacesMap.values()];
    setSurfaces(nextSurfaces);
    // Never invent a task ID or register against a different active Task.
    if (!taskId) return;
    void window.browser.agentA2uiRegisterSurfaces(taskId, nextSurfaces.map(surface => surface.id)).catch(() => undefined);
  }, [processor, taskId]);

  useEffect(() => {
    injectStyles();
  }, []);

  useEffect(() => {
    const created = processor.onSurfaceCreated(refreshSurfaces);
    const deleted = processor.onSurfaceDeleted(refreshSurfaces);
    refreshSurfaces();
    return () => {
      created.unsubscribe();
      deleted.unsubscribe();
      processor.dispose();
    };
  }, [processor, refreshSurfaces]);

  useEffect(() => {
    if (messages.length < processedCount.current) {
      processedCount.current = 0;
      setSurfaces([]);
      setErrors([]);
      setProcessor(createProcessor());
      return;
    }
    const pending = messages.slice(processedCount.current);
    for (const payload of pending) {
      if (new TextEncoder().encode(payload).byteLength > MAX_A2UI_V1_MESSAGE_BYTES) {
        setErrors(current => [...current.slice(-4), `A2UI 1.0 单条消息超过 ${MAX_A2UI_V1_MESSAGE_BYTES} 字节。`]);
        continue;
      }
      try {
        const parsed = JSON.parse(payload) as AgentToRendererMessage[];
        if (!Array.isArray(parsed) || parsed.length > MAX_A2UI_V1_MESSAGES) {
          throw new Error(`A2UI 1.0 消息必须是最多 ${MAX_A2UI_V1_MESSAGES} 条消息的数组。`);
        }
        const result = processor.processMessagesWithErrors(parsed);
        if (result.length) {
          setErrors(current => [...current, ...result.map(error => error.error?.message ?? "A2UI 消息校验失败")].slice(-5));
        }
      } catch (error) {
        setErrors(current => [...current.slice(-4), error instanceof Error ? error.message : String(error)]);
      }
    }
    processedCount.current = messages.length;
    refreshSurfaces();
  }, [messages, processor, refreshSurfaces, createProcessor]);

  if (!messages.length && !surfaces.length) return null;
  return <section className="agent-a2ui-v1-canvas" style={{ display: "grid", gap: 12, minWidth: 0 }}>
    <Space>
      <Typography.Text strong>{title}</Typography.Text>
      <Tag color="blue">A2UI 1.0</Tag>
      <Tag>{surfaces.length} 个界面</Tag>
    </Space>
    {errors.map((error, index) => <Alert key={index} type="warning" showIcon message={error} />)}
    {surfaces.length
      ? surfaces.map(surface => <div className="agent-a2ui-v1-surface" key={surface.id}>
          <ErrorBoundary title="A2UI 界面渲染失败"><A2uiSurface surface={surface} /></ErrorBoundary>
        </div>)
      : <Empty description="尚无可显示的 A2UI Surface" />}
  </section>;
}
