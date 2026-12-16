import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Alert, Spin, Typography } from "antd";

type ChartComponent = ComponentType<Record<string, unknown>>;

export interface FinanceChartProps {
  chartType: string;
  data: unknown;
  title?: string;
  xField?: string;
  yField?: string;
  seriesField?: string;
  height?: number;
  options?: unknown;
}

// @ant-design/charts bundles every supported chart type. Import it on demand
// so the initial renderer payload does not carry the whole library.
const chartLoaders: Record<string, () => Promise<ChartComponent>> = {
  line: () => import("@ant-design/charts").then(m => m.Line as ChartComponent),
  area: () => import("@ant-design/charts").then(m => m.Area as ChartComponent),
  column: () => import("@ant-design/charts").then(m => m.Column as ChartComponent),
  bar: () => import("@ant-design/charts").then(m => m.Bar as ChartComponent),
  pie: () => import("@ant-design/charts").then(m => m.Pie as ChartComponent),
  dualAxes: () => import("@ant-design/charts").then(m => m.DualAxes as ChartComponent),
  scatter: () => import("@ant-design/charts").then(m => m.Scatter as ChartComponent),
  radar: () => import("@ant-design/charts").then(m => m.Radar as ChartComponent),
  rose: () => import("@ant-design/charts").then(m => m.Rose as ChartComponent),
  treemap: () => import("@ant-design/charts").then(m => m.Treemap as ChartComponent),
  waterfall: () => import("@ant-design/charts").then(m => m.Waterfall as ChartComponent),
  sankey: () => import("@ant-design/charts").then(m => m.Sankey as ChartComponent),
};

const HEIGHT_MIN = 180;
const HEIGHT_MAX = 720;
const MAX_DATA_POINTS = 20_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const BLOCKED_OPTION_KEYS = /^(on[a-z0-9_]*|html|customcontent|formatter|renderer|render|container|data|width|height|autofit|animation|plugin|callback)$/i;
const UNSAFE_OPTION_TEXT = /javascript\s*:|data\s*:|url\s*\(|<\s*\/?\s*[a-z][^>]*>|\bon[a-z]+\s*=/i;

function hasUnsafeChartOption(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (typeof value === "string") return UNSAFE_OPTION_TEXT.test(value);
  if (value === null || typeof value === "number" || typeof value === "boolean") return false;
  if (Array.isArray(value)) return value.length > 500 || value.some(item => hasUnsafeChartOption(item, depth + 1));
  if (!isRecord(value)) return true;
  const entries = Object.entries(value);
  return entries.length > 100 || entries.some(([key, item]) =>
    BLOCKED_OPTION_KEYS.test(key) || hasUnsafeChartOption(item, depth + 1)
  );
}

export default function FinanceChart({ chartType, data, title, xField, yField, seriesField, height, options }: FinanceChartProps) {
  const config = useMemo(() => {
    if (!Array.isArray(data) || data.length > MAX_DATA_POINTS) {
      return { error: "图表数据必须是数组，最多 20,000 个数据点。" };
    }
    try {
      if (JSON.stringify(data).length > 1_000_000) return { error: "图表数据超过 1 MB，请先聚合或分页。" };
    } catch {
      return { error: "图表数据无法序列化。" };
    }
    const load = chartLoaders[chartType];
    if (!load) return { error: "不支持的图表类型：" + chartType };
    const rawOptions = isRecord(options) ? options : {};
    let optionsJson = "";
    try { optionsJson = JSON.stringify(rawOptions); } catch {
      return { error: "图表配置无法序列化。" };
    }
    if (optionsJson.length > 32_000) return { error: "图表配置超过 32 KB。" };
    if (hasUnsafeChartOption(rawOptions)) {
      return { error: "图表配置含有 HTML、回调或不安全字段，已拒绝渲染。" };
    }
    const chartHeight = Math.max(HEIGHT_MIN, Math.min(HEIGHT_MAX, Number(height) || 340));
    const base: Record<string, unknown> = {
      ...rawOptions,
      data,
      height: chartHeight,
      autoFit: true,
      animation: false,
    };
    if (xField) base.xField = xField;
    if (yField) base.yField = yField;
    if (seriesField) base.colorField = seriesField;
    return { base, load };
  }, [chartType, data, height, options, xField, yField, seriesField]);

  const [ChartComponent, setChartComponent] = useState<ChartComponent | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if ("error" in config) {
      setChartComponent(null);
      setLoadError("");
      return;
    }
    let active = true;
    setChartComponent(null);
    setLoadError("");
    void config.load().then(loaded => {
      if (active) setChartComponent(() => loaded);
    }).catch(() => {
      if (active) setLoadError("图表组件加载失败，请稍后重试。");
    });
    return () => { active = false; };
  }, [config]);

  if ("error" in config) return <Alert type="warning" showIcon message={config.error} />;
  if (loadError) return <Alert type="error" showIcon message={loadError} />;
  if (!ChartComponent) return <Spin size="small" />;
  return <section className="agent-finance-chart" role="img" aria-label={title || "数据图表"} style={{ minWidth: 0, width: "100%" }}>
    {title && <Typography.Title level={5} style={{ margin: "0 0 8px" }}>{title}</Typography.Title>}
    <ChartComponent {...config.base} />
  </section>;
}
