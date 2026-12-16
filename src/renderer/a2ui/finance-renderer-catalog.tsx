import { lazy, Suspense, type ReactNode } from "react";
import { createComponentImplementation } from "@a2ui/react";
import type { ReactCatalogComponent } from "@a2ui/react";
import type { FinanceChartProps } from "../components/FinanceChart";
import type { KnowledgeGraphProps } from "../components/KnowledgeGraph";
import type { WorkflowDiagramProps } from "../components/WorkflowDiagram";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { Catalog } from "@a2ui/web_core";
import { FinanceChartApi, KnowledgeGraphApi, WorkflowDiagramApi, FINANCE_A2UI_CATALOG_ID } from "../../shared/a2ui-finance-catalog.mjs";
import ErrorBoundary from "../ErrorBoundary";

// Each visualization pulls in a different chart/graph stack. Load them only
// when an A2UI surface actually renders one.
const FinanceChart = lazy(() => import("../components/FinanceChart"));
const KnowledgeGraph = lazy(() => import("../components/KnowledgeGraph"));
const WorkflowDiagram = lazy(() => import("../components/WorkflowDiagram"));

const cardBoundary = (title: string, children: ReactNode) => <ErrorBoundary title={title}>
  <Suspense fallback={null}>{children}</Suspense>
</ErrorBoundary>;

const FinanceChartImplementation = createComponentImplementation(
  FinanceChartApi,
  ({ props }) => cardBoundary("图表渲染失败", <FinanceChart {...(props as unknown as FinanceChartProps)} />),
);

const KnowledgeGraphImplementation = createComponentImplementation(
  KnowledgeGraphApi,
  ({ props }) => cardBoundary("关系图渲染失败", <KnowledgeGraph
    {...(props as unknown as KnowledgeGraphProps)}
    setSelectedNodeId={props.setSelectedNodeId as ((nodeId: string) => void) | undefined}
    onNodeSelect={() => props.onNodeSelect?.()}
  />),
);

const WorkflowDiagramImplementation = createComponentImplementation(
  WorkflowDiagramApi,
  ({ props }) => cardBoundary("流程图渲染失败", <WorkflowDiagram
    {...(props as unknown as WorkflowDiagramProps)}
    onSave={(json) => {
      props.setGraphData?.(json);
      props.onSave?.();
    }}
  />),
);

const implementations: ReactCatalogComponent[] = [
  ...basicCatalog.components.values(),
  FinanceChartImplementation,
  KnowledgeGraphImplementation,
  WorkflowDiagramImplementation,
];

export const financeRendererCatalog = new Catalog<ReactCatalogComponent>(
  FINANCE_A2UI_CATALOG_ID,
  "1.0",
  implementations,
  [...basicCatalog.functions.values()],
  {
    themeSchema: basicCatalog.themeSchema,
    instructions: "Use FinanceChart for statistical/financial charts, KnowledgeGraph for relationship networks, and WorkflowDiagram for editable processes and lineage.",
  },
) as unknown as Catalog<ReactCatalogComponent>;
