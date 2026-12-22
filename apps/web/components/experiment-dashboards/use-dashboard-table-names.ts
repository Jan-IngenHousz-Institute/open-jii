import { useLinkedVisualizations } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";

import type { ExperimentDashboardWidget } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";

import { dashboardVisualizationIds } from "./dashboard-shared-reads-context";

/**
 * The tables a dashboard's charts and table widgets read, so its freshness
 * reports their newest data. An unresolved link needs an empty list,
 * since undefined selects every table in the experiment.
 */
export function useDashboardTableNames(
  experimentId: string,
  widgets: ExperimentDashboardWidget[],
): string[] | undefined {
  const ids = dashboardVisualizationIds(widgets);
  const { charts = [] } = useLinkedVisualizations(experimentId, ids, "freshness");
  const tableByVisualization = new Map(
    charts.map((visualization) => [
      visualization.id,
      [
        visualization.dataConfig.tableName,
        ...(visualization.dataConfig.join ? [visualization.dataConfig.join.tableName] : []),
      ],
    ]),
  );

  const tableOf = (widget: ExperimentDashboardWidget): string[] | undefined => {
    if (widget.type === "visualization") {
      return widget.config.visualizationId === undefined
        ? undefined
        : tableByVisualization.get(widget.config.visualizationId);
    }
    const name = widget.type === "table" ? widget.config.tableName : undefined;
    return name === undefined ? undefined : [name];
  };

  const names = [...new Set(widgets.flatMap((widget) => tableOf(widget) ?? []))];
  return names.length > 0 || ids.length > 0 ? names : undefined;
}
