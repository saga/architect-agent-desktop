import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import type { EChartsOption } from "echarts";
import {
  BarChart, CandlestickChart, LineChart, PieChart, ScatterChart,
} from "echarts/charts";
import {
  AxisPointerComponent, DataZoomComponent, DatasetComponent, GridComponent,
  LegendComponent, TitleComponent, TooltipComponent, VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { Alert } from "antd";
import { sanitizeEChartsOption } from "./chart-option-sanitize";

echarts.use([
  BarChart, CandlestickChart, LineChart, PieChart, ScatterChart,
  AxisPointerComponent, DataZoomComponent, DatasetComponent, GridComponent,
  LegendComponent, TitleComponent, TooltipComponent, VisualMapComponent, CanvasRenderer,
]);

export interface FinancialChartProps {
  option: EChartsOption | Record<string, unknown>;
  height?: number;
  label?: string;
}

export default function FinancialChart({ option, height = 360, label }: FinancialChartProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ReturnType<typeof echarts.init> | null>(null);
  // Fail closed with a warning card instead of throwing during render: an
  // oversized/hostile agent-supplied option must never white-screen the window.
  const sanitized = useMemo(() => sanitizeEChartsOption<EChartsOption | Record<string, unknown>>(option), [option]);
  const chartHeight = Math.max(220, Math.min(760, Number.isFinite(height) ? height : 360));

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const chart = echarts.init(element, undefined, { renderer: "canvas", useDirtyRect: true });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.dispose();
      if (chartRef.current === chart) chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (sanitized.ok) chartRef.current?.setOption(sanitized.option, { notMerge: true, lazyUpdate: true });
  }, [sanitized]);

  if (!sanitized.ok) return <Alert type="warning" showIcon message="图表无法渲染" description={sanitized.error} />;

  return <figure className="agent-financial-chart" style={{ margin: 0, width: "100%" }} aria-label={label || "金融分析图表"}>
    {label && <figcaption style={{ fontWeight: 600, marginBottom: 8 }}>{label}</figcaption>}
    <div ref={elementRef} role="img" aria-label={label || "金融分析图表"} style={{ height: chartHeight, width: "100%", minWidth: 0 }} />
  </figure>;
}
