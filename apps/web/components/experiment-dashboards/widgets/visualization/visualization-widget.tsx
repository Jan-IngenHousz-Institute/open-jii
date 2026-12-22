"use client";

import { visualizationDetailKey } from "@/hooks/experiment/useExperimentVisualization/visualization-detail";
import {
  DashboardVisualizationIds,
  useExperimentVisualizationIndex,
  useMissingLink,
} from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import { useContext } from "react";

import type { ExperimentVisualizationWidget } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { useTranslation } from "@repo/i18n";

import { WidgetEmptyState } from "../shell/widget-empty-state";
import { WidgetLoading } from "../shell/widget-loading";
import { LoadedVisualizationView, MissingVisualization } from "./loaded-visualization-view";

interface VisualizationWidgetViewProps {
  widget: ExperimentVisualizationWidget;
  experimentId: string;
}

export default function VisualizationWidgetView({
  widget,
  experimentId,
}: VisualizationWidgetViewProps) {
  const { t } = useTranslation("experimentDashboards");
  const client = useQueryClient();
  // One list read serves every widget on the dashboard; the loaded view then
  // finds its row in the cache instead of making its own request.
  const visualizationId = widget.config.visualizationId;
  const linked = useContext(DashboardVisualizationIds);
  const index = useExperimentVisualizationIndex(experimentId, !!visualizationId);
  const missing = useMissingLink(experimentId, visualizationId, "widget");
  if (!visualizationId) {
    return (
      <WidgetEmptyState
        icon={BarChart3}
        title={t("widget.emptyVisualization")}
        description={t("widget.emptyVisualizationDescription")}
      />
    );
  }
  // A background error retains the last complete list. A new set of links
  // can also include a chart already known to be missing on another dashboard.
  if (
    linked?.includes(visualizationId) &&
    (missing || (index.data && !index.data.some((chart) => chart.id === visualizationId)))
  ) {
    return <MissingVisualization />;
  }
  // Changing another link starts a new batch. Keep an existing chart mounted.
  if (
    index.isPending &&
    !client.getQueryData(visualizationDetailKey(experimentId, visualizationId))
  ) {
    return <WidgetLoading />;
  }
  return (
    <LoadedVisualizationView
      key={`${experimentId}:${visualizationId}`}
      widget={widget}
      visualizationId={visualizationId}
      experimentId={experimentId}
    />
  );
}
