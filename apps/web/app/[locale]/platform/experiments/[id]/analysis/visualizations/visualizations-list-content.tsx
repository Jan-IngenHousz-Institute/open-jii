"use client";

import { lineChartType } from "@/components/experiment-visualizations/charts/basic/line";
import { SummaryListState } from "@/components/overview-table/summary-list-state";
import { canEditExperimentContent } from "@/hooks/experiment/useExperimentAccess/can-edit-experiment-content";
import { useExperimentAccess } from "@/hooks/experiment/useExperimentAccess/useExperimentAccess";
import { useExperimentVisualizationCreate } from "@/hooks/experiment/useExperimentVisualizationCreate/useExperimentVisualizationCreate";
import { useAllExperimentVisualizations } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { useLocale } from "@/hooks/useLocale";
import { Loader2, Plus } from "lucide-react";
import { notFound, useParams, useRouter } from "next/navigation";
import ExperimentVisualizationsList from "~/components/experiment-visualizations/list/experiment-visualizations-list";
import ExperimentVisualizationsHighlights from "~/components/experiment-visualizations/list/highlights/experiment-visualizations-highlights";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

export default function ExperimentVisualizationsPage() {
  const { t } = useTranslation("experimentVisualizations");
  const { id: experimentId } = useParams<{ id: string }>();
  const router = useRouter();
  const locale = useLocale();

  const { data: accessData } = useExperimentAccess(experimentId);
  const experimentData = accessData?.experiment;
  const hasAccess = accessData?.isAdmin;

  if (experimentData?.status === "archived") {
    notFound();
  }

  const summaries = useAllExperimentVisualizations(experimentId);

  const { mutate: createVisualization, isPending: isCreating } = useExperimentVisualizationCreate({
    experimentId,
    onSuccess: (created) => {
      router.push(
        `/${locale}/platform/experiments/${experimentId}/analysis/visualizations/${created.id}`,
      );
    },
  });

  const handleCreate = () => {
    const defaultName = `${t("workspace.layout.untitled")} - ${new Date().toLocaleDateString(
      locale,
      {
        month: "short",
        day: "numeric",
        year: "numeric",
      },
    )}`;
    createVisualization({
      id: experimentId,
      name: defaultName,
      chartFamily: lineChartType.family,
      chartType: lineChartType.type,
      config: { ...lineChartType.defaultConfig() },
      dataConfig: lineChartType.defaultDataConfig(),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end gap-4">
        <Button onClick={handleCreate} disabled={!hasAccess || isCreating}>
          {isCreating ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Plus className="mr-2 h-4 w-4" aria-hidden />
          )}
          {t("ui.actions.create")}
        </Button>
      </div>

      <SummaryListState query={summaries}>
        <ExperimentVisualizationsHighlights
          visualizations={
            summaries.data?.flatMap((chart) => (chart.preview ? [chart.preview] : [])) ?? []
          }
          experimentId={experimentId}
          isLoading={summaries.isPending}
        />

        <ExperimentVisualizationsList
          visualizations={summaries.data ?? []}
          experimentId={experimentId}
          isLoading={summaries.isPending}
          canDuplicate={canEditExperimentContent(accessData)}
        />
      </SummaryListState>
    </div>
  );
}
