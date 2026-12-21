"use client";

import { SummaryListState } from "@/components/overview-table/summary-list-state";
import { useAllExperimentVisualizations } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { useParams } from "next/navigation";
import ExperimentVisualizationsList from "~/components/experiment-visualizations/list/experiment-visualizations-list";

import { useTranslation } from "@repo/i18n";

export default function ExperimentVisualizationsPage() {
  const { t } = useTranslation("experimentVisualizations");
  const { id } = useParams<{ id: string }>();

  const summaries = useAllExperimentVisualizations(id);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{t("ui.title")}</h1>
        {/* No create button for archived experiments */}
      </div>

      <SummaryListState query={summaries}>
        <ExperimentVisualizationsList
          visualizations={summaries.data ?? []}
          experimentId={id}
          isLoading={summaries.isPending}
          isArchived
        />
      </SummaryListState>
    </div>
  );
}
