"use client";

import { ErrorDisplay } from "@/components/error-display";
import ExperimentVisualizationsDisplay from "@/components/experiment-visualizations/list/experiment-visualizations-display";
import { SummaryListState } from "@/components/overview-table/summary-list-state";
import { useExperimentAccess } from "@/hooks/experiment/useExperimentAccess/useExperimentAccess";
import { useExperimentContributors } from "@/hooks/experiment/useExperimentContributors/useExperimentContributors";
import { useExperimentLocations } from "@/hooks/experiment/useExperimentLocations/useExperimentLocations";
import { useAllExperimentVisualizations } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { notFound } from "next/navigation";
import { use, useRef } from "react";
import { ExperimentDataInventory } from "~/components/experiment-overview/experiment-data-inventory";
import { ExperimentDescription } from "~/components/experiment-overview/experiment-description";
import { ExperimentDetailsCard } from "~/components/experiment-overview/experiment-details/experiment-details-card";
import { ExperimentLinkedWorkbook } from "~/components/experiment-overview/experiment-linked-workbook";

import type { Experiment } from "@repo/api/domains/experiment/experiment.schema";
import { useTranslation } from "@repo/i18n";

interface ExperimentOverviewPageProps {
  params: Promise<{ id: string }>;
}

export default function ExperimentOverviewPage({ params }: ExperimentOverviewPageProps) {
  const { id } = use(params);
  const { t } = useTranslation("experiments");

  // Experiment with access info
  const { data: accessData, isLoading, error } = useExperimentAccess(id);
  const experiment = accessData?.experiment;

  // Locations
  const { data: locationsData } = useExperimentLocations(id);
  const locations = locationsData ?? [];

  // Contributors (people with a grant that lets them add data here)
  const {
    data: contributorsData,
    isLoading: isContributorsLoading,
    isError: isContributorsError,
  } = useExperimentContributors(id);
  const contributors = contributorsData?.contributors ?? [];
  const collaboratorCount = contributorsData?.collaboratorCount ?? 0;

  // Visualizations
  const summaries = useAllExperimentVisualizations(id);

  const initialStatusRef = useRef<Experiment["status"] | null>(null);

  if (isLoading) return <div>{t("loading")}</div>;

  if (error) return <ErrorDisplay error={error} title={t("failedToLoad")} />;

  if (!accessData) return <div>{t("notFound")}</div>;

  if (!experiment) return <div>{t("notFound")}</div>;

  initialStatusRef.current ??= experiment.status;

  if (initialStatusRef.current !== "archived") {
    notFound();
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      {/* RIGHT SIDE — EXPERIMENT DETAILS CARD (First on mobile) */}
      <ExperimentDetailsCard
        experimentId={id}
        experiment={experiment}
        locations={locations}
        contributors={contributors}
        collaboratorCount={collaboratorCount}
        isContributorsError={isContributorsError}
        isContributorsLoading={isContributorsLoading}
        canManage={accessData.isAdmin}
        canTransfer={accessData.capabilities.canTransfer}
        canContribute={accessData.capabilities.canContribute}
        isArchived
      />

      {/* LEFT SIDE CONTENT (Second on mobile) */}
      {/* `flex-1` keeps `min-width: auto`, so a content-based minimum wins over the
          available width. The dashboards carousel reports the sum of its slides as
          its min-content, so enough dashboards pushed the details panel off-screen. */}
      <div className="min-w-0 flex-1 space-y-10 lg:order-1">
        <ExperimentDescription
          experimentId={id}
          description={experiment.description ?? ""}
          isArchived
        />
        <ExperimentLinkedWorkbook
          workbookId={experiment.workbookId}
          workbookVersionId={experiment.workbookVersionId}
        />

        <ExperimentDataInventory experimentId={id} isArchived />

        <SummaryListState query={summaries}>
          <ExperimentVisualizationsDisplay
            experimentId={id}
            visualizations={summaries.data ?? []}
            isLoading={summaries.isPending}
            isArchived
          />
        </SummaryListState>
      </div>
    </div>
  );
}
