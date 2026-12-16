import { lazy, Suspense, useMemo, type ComponentProps, type ReactNode } from "react";
import { Alert, Button, Card, Divider, Spin, Statistic, Table, Typography } from "antd";
import { XCard, registerCatalog } from "@ant-design/x-card";
import type { ActionPayload, XAgentCommand_v0_9, Catalog } from "@ant-design/x-card";
import { AGENT_A2UI_CATALOG_ID, validateAgentA2UICommands } from "../../shared/a2ui";
import ErrorBoundary from "../ErrorBoundary";
import { sanitizeEChartsOption } from "./chart-option-sanitize";

// The legacy ECharts stack is only needed for historical v0 cards; keep it
// out of the initial bundle and load it when such a card first renders.
const FinancialChart = lazy(() => import("./FinancialChart"));

/** Hard limits for agent-supplied v0 payloads, checked before JSON.parse. */
export const MAX_A2UI_V0_CONTENT_CHARS = 256_000;
export const MAX_A2UI_V0_CONTENT_BYTES = 256_000;
export const MAX_A2UI_V0_COMMANDS = 100;

const cardCatalog: Catalog = {
  catalogId: AGENT_A2UI_CATALOG_ID,
  components: {
    Column: { type: "object", properties: { gap: { type: "number", minimum: 4, maximum: 32 } } },
    Row: { type: "object", properties: { gap: { type: "number", minimum: 4, maximum: 32 } } },
    Card: { type: "object", properties: { title: { type: "string", maxLength: 200 } } },
    Text: { type: "object", properties: { text: { type: "string", maxLength: 12_000 }, variant: { enum: ["title", "heading", "body", "secondary"] } }, required: ["text"] },
    Metric: { type: "object", properties: { title: { type: "string", maxLength: 200 }, value: { type: ["string", "number"] }, suffix: { type: "string", maxLength: 32 }, precision: { type: "number", minimum: 0, maximum: 6 }, status: { enum: ["normal", "positive", "negative"] } }, required: ["title", "value"] },
    FinancialChart: { type: "object", properties: {
      label: { type: "string", maxLength: 200 },
      height: { type: "number", minimum: 220, maximum: 760 },
      option: { type: "object", description: "ECharts option; must pass the shared fail-closed sanitizer (no callbacks/HTML/scriptable URLs, <=50KB)." },
    }, required: ["option"] },
    DataTable: { type: "object", properties: {
      columns: { type: "array", maxItems: 30, items: { type: "object" } },
      data: { type: "array", maxItems: 500, items: { type: "object" } },
      pageSize: { type: "number", minimum: 1, maximum: 50 },
    }, required: ["columns", "data"] },
    Divider: { type: "object", properties: { orientation: { enum: ["horizontal", "vertical"] } } },
    Button: { type: "object", properties: { text: { type: "string", maxLength: 200 }, label: { type: "string", maxLength: 200 }, variant: { enum: ["default", "primary"] }, disabled: { type: "boolean" }, action: { type: "object" } }, required: ["action"] },
  },
};

// Registration is idempotent and happens once when this lazily loaded module
// is imported, not on every render.
let catalogRegistered = false;
function ensureCatalogRegistered(): void {
  if (catalogRegistered) return;
  registerCatalog(cardCatalog);
  catalogRegistered = true;
}
ensureCatalogRegistered();

type DynamicProps = Record<string, unknown> & { children?: ReactNode };

function textOf(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}
function numberOf(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function Column({ children, gap = 12 }: DynamicProps) {
  return <div style={{ display: "flex", flexDirection: "column", gap: Math.max(4, Math.min(32, numberOf(gap, 12))), minWidth: 0 }}>{children}</div>;
}

function Row({ children, gap = 12 }: DynamicProps) {
  return <div style={{ display: "flex", flexWrap: "wrap", alignItems: "stretch", gap: Math.max(4, Math.min(32, numberOf(gap, 12))), minWidth: 0 }}>{children}</div>;
}

function Text({ text, variant = "body" }: DynamicProps) {
  if (variant === "title") return <Typography.Title level={3} style={{ margin: 0 }}>{textOf(text)}</Typography.Title>;
  if (variant === "heading") return <Typography.Title level={5} style={{ margin: 0 }}>{textOf(text)}</Typography.Title>;
  if (variant === "secondary") return <Typography.Text type="secondary">{textOf(text)}</Typography.Text>;
  return <Typography.Paragraph style={{ margin: 0, whiteSpace: "pre-wrap" }}>{textOf(text)}</Typography.Paragraph>;
}

function Metric({ title, value, suffix, precision, status = "normal" }: DynamicProps) {
  return <Card size="small" style={{ minWidth: 140, flex: "1 1 160px" }}>
    <Statistic title={textOf(title)} value={(typeof value === "string" || typeof value === "number") ? value : "—"}
      suffix={typeof suffix === "string" ? suffix : undefined}
      precision={typeof precision === "number" ? Math.max(0, Math.min(6, precision)) : undefined}
      valueStyle={status === "positive" ? { color: "#cf1322" } : status === "negative" ? { color: "#389e0d" } : undefined} />
  </Card>;
}

function DynamicCard({ children, title }: DynamicProps) {
  return <Card size="small" title={textOf(title) || undefined}>{children}</Card>;
}

function DynamicChart(props: DynamicProps) {
  if (!props.option || typeof props.option !== "object" || Array.isArray(props.option)) {
    return <Alert type="warning" message="图表配置无效" />;
  }
  // Pre-validate with the shared fail-closed sanitizer so a hostile option
  // degrades to this warning instead of reaching ECharts at all.
  const check = sanitizeEChartsOption(props.option);
  if (!check.ok) return <Alert type="warning" message="图表无法渲染" description={check.error} />;
  return <ErrorBoundary title="图表渲染失败">
    <Suspense fallback={<Spin size="small" />}>
      <FinancialChart option={check.option as Record<string, unknown>} height={numberOf(props.height, 360)} label={textOf(props.label) || undefined} />
    </Suspense>
  </ErrorBoundary>;
}

function ActionButton({ text, label, variant = "default", disabled, action, onAction }: DynamicProps) {
  return <Button type={variant === "primary" ? "primary" : "default"} disabled={disabled === true}
    onClick={() => {
      if (typeof onAction !== "function") return;
      const eventName = textOf(recordOf(recordOf(action).event).name) || "agent_action";
      (onAction as (name: string, payload: Record<string, unknown>) => void)(eventName, {});
    }}>
    {textOf(text ?? label) || "继续"}
  </Button>;
}

function DynamicTable({ columns, data, pageSize = 8 }: DynamicProps) {
  if (!Array.isArray(columns) || !Array.isArray(data)) return <Alert type="warning" message="表格数据无效" />;
  const safeColumns = columns.slice(0, 30).filter(column => column && typeof column === "object").map((rawColumn, index) => {
    const column = recordOf(rawColumn);
    return {
      title: textOf(column.title ?? column.dataIndex ?? "Column " + (index + 1)).slice(0, 120),
      dataIndex: textOf(column.dataIndex ?? column.key ?? "column_" + index),
      key: textOf(column.key ?? column.dataIndex ?? index),
      ellipsis: true,
    };
  });
  const safeData = data.slice(0, 500).filter(row => row && typeof row === "object");
  return <Table size="small" pagination={{ pageSize: Math.max(1, Math.min(50, numberOf(pageSize, 8))) }}
    columns={safeColumns} dataSource={safeData} rowKey={(row: Record<string, unknown>, index) => String(row.id ?? index)} />;
}

type CardComponents = NonNullable<ComponentProps<typeof XCard.Box>["components"]>;
const components: CardComponents = {
  Column, Row, Card: DynamicCard, Text, Metric, FinancialChart: DynamicChart,
  DataTable: DynamicTable, Divider: () => <Divider style={{ margin: "6px 0" }} />, Button: ActionButton,
};

interface AgentA2UICardProps {
  content: string;
  onAction?: (payload: ActionPayload) => void;
}

export default function AgentA2UICard({ content, onAction }: AgentA2UICardProps) {
  const parsed = useMemo(() => {
    try {
      if (content.length > MAX_A2UI_V0_CONTENT_CHARS) throw new Error("A2UI 卡片内容超过 256 KB 上限。");
      if (new TextEncoder().encode(content).byteLength > MAX_A2UI_V0_CONTENT_BYTES) {
        throw new Error("A2UI 卡片内容超过 256 KB 上限。");
      }
      const commands = validateAgentA2UICommands(JSON.parse(content) as unknown);
      if (commands.length > MAX_A2UI_V0_COMMANDS) throw new Error("A2UI commands 最多 100 条。");
      const surfaceCommand = commands.find(item => item && typeof item === "object" && "createSurface" in item) as { createSurface?: { surfaceId?: string } } | undefined;
      const surfaceId = surfaceCommand?.createSurface?.surfaceId;
      if (typeof surfaceId !== "string" || !surfaceId) throw new Error("A2UI Surface 缺失。");
      return { commands: commands as unknown as XAgentCommand_v0_9[], surfaceId, error: "" };
    } catch (error) {
      return { commands: [] as XAgentCommand_v0_9[], surfaceId: "", error: error instanceof Error ? error.message : String(error) };
    }
  }, [content]);

  if (parsed.error) return <Alert type="warning" showIcon message="无法渲染 Agent 卡片" description={parsed.error} />;
  return <div className="agent-a2ui-card">
    <XCard.Box
      commands={parsed.commands}
      onAction={(payload: ActionPayload) => onAction?.(payload)}
      components={components}
    >
      <XCard.Card id={parsed.surfaceId} />
    </XCard.Box>
  </div>;
}
