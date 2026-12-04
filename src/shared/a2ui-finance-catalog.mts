import { Catalog } from "@a2ui/web_core";
import type { ComponentApi } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { CommonSchemas } from "@a2ui/web_core/v1_0";
import { z } from "zod/v3";

// Keep the deeply nested CommonSchemas types opaque so z.object() stays shallow.
const dyn = (schema: unknown) => schema as z.ZodTypeAny;

export const FINANCE_A2UI_CATALOG_ID =
  "https://architect-agent-desktop.local/a2ui/catalog/finance/1.0";

export const FinanceChartApi: ComponentApi = {
  name: "FinanceChart",
  schema: z.object({
    chartType: z.enum([
      "line", "area", "column", "bar", "pie", "dualAxes",
      "scatter", "radar", "rose", "treemap", "waterfall", "sankey",
    ]),
    data: dyn(CommonSchemas.DynamicValue),
    title: dyn(CommonSchemas.DynamicString).optional(),
    xField: dyn(CommonSchemas.DynamicString).optional(),
    yField: dyn(CommonSchemas.DynamicString).optional(),
    seriesField: dyn(CommonSchemas.DynamicString).optional(),
    height: dyn(CommonSchemas.DynamicNumber).optional(),
    options: dyn(CommonSchemas.DynamicValue).optional(),
  }).strict() as unknown as ComponentApi["schema"],
};

export const KnowledgeGraphApi: ComponentApi = {
  name: "KnowledgeGraph",
  schema: z.object({
    nodes: dyn(CommonSchemas.DynamicValue),
    edges: dyn(CommonSchemas.DynamicValue).optional(),
    layout: z.enum(["force", "dagre", "radial", "circular", "concentric"]).optional(),
    title: dyn(CommonSchemas.DynamicString).optional(),
    height: dyn(CommonSchemas.DynamicNumber).optional(),
    interactive: dyn(CommonSchemas.DynamicBoolean).optional(),
    selectedNodeId: dyn(CommonSchemas.DynamicString).optional(),
    onNodeSelect: dyn(CommonSchemas.Action).optional(),
  }).strict() as unknown as ComponentApi["schema"],
};

export const WorkflowDiagramApi: ComponentApi = {
  name: "WorkflowDiagram",
  schema: z.object({
    graphData: dyn(CommonSchemas.DynamicValue),
    title: dyn(CommonSchemas.DynamicString).optional(),
    height: dyn(CommonSchemas.DynamicNumber).optional(),
    editable: dyn(CommonSchemas.DynamicBoolean).optional(),
    onSave: dyn(CommonSchemas.Action).optional(),
  }).strict() as unknown as ComponentApi["schema"],
};

export const FINANCE_A2UI_COMPONENT_APIS = [
  FinanceChartApi,
  KnowledgeGraphApi,
  WorkflowDiagramApi,
] as const;

export type FinanceA2UIComponentName =
  | "FinanceChart"
  | "KnowledgeGraph"
  | "WorkflowDiagram";

export function createAgentFinanceCatalog(): Catalog<ComponentApi> {
  return new Catalog<ComponentApi>(
    FINANCE_A2UI_CATALOG_ID,
    "1.0",
    [...basicCatalog.components.values(), ...FINANCE_A2UI_COMPONENT_APIS] as ComponentApi[],
    [...basicCatalog.functions.values()],
    {
      themeSchema: basicCatalog.themeSchema,
      instructions: "Use FinanceChart for quantitative analysis. KnowledgeGraph is a read-only relationship view; when node selection should notify the Agent, bind selectedNodeId to a data-model @path and define onNodeSelect with an action.event context that references that same @path. WorkflowDiagram is for editable processes and lineage; bind graphData to a data-model @path, set editable=true, and define onSave with an action.event context containing graphData bound to that @path so the edited JSON is synchronized. Keep large datasets in the initial surface dataModel rather than duplicating them in component structure. Do not generate component code.",
    },
  );
}
