"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { useExperimentVisualization } from "@/hooks/experiment/useExperimentVisualization/useExperimentVisualization";
import { Plus } from "lucide-react";
import { useState } from "react";

import type { ExperimentVisualizationSummary } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardDescription, CardTitle } from "@repo/ui/components/card";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@repo/ui/components/select";
import { Skeleton } from "@repo/ui/components/skeleton";

import ExperimentVisualizationRenderer from "../experiment-visualization-renderer";

interface ExperimentVisualizationsDisplayProps {
  experimentId: string;
  visualizations: ExperimentVisualizationSummary[];
  isLoading?: boolean;
  isArchived?: boolean;
  hasAccess?: boolean;
}

export default function ExperimentVisualizationsDisplay({
  experimentId,
  visualizations,
  isLoading = false,
  isArchived = false,
  hasAccess = false,
}: ExperimentVisualizationsDisplayProps) {
  const { t } = useTranslation("experimentVisualizations");
  const [selectedVisualizationId, setSelectedVisualizationId] = useState<string>("");

  const selectedVisualization =
    visualizations.find((viz) => viz.id === selectedVisualizationId) ?? visualizations[0];

  if (isLoading) {
    return (
      <div className="space-y-4 p-0">
        <div>
          <CardTitle>{t("ui.title")}</CardTitle>
          <CardDescription>{t("selector.noVisualizations")}</CardDescription>
        </div>
        <Skeleton className="h-[250px]" />
      </div>
    );
  }

  if (visualizations.length === 0) {
    return (
      <div className="space-y-4">
        <div className="p-0">
          <CardTitle>{t("ui.title")}</CardTitle>
          <CardDescription>{t("selector.noVisualizations")}</CardDescription>
        </div>
        <Card padding="none" className="shadow-none">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <div className="bg-muted mb-4 flex h-24 w-24 items-center justify-center rounded-full">
              <svg
                className="text-muted-foreground h-12 w-12"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                />
              </svg>
            </div>
            {isArchived || !hasAccess ? (
              <Button variant="secondary" disabled>
                <Plus className="size-4" aria-hidden />
                {t("selector.createVisualization")}
              </Button>
            ) : (
              <IntentLink
                href={`/en-US/platform/experiments/${experimentId}/analysis/visualizations`}
                passHref
              >
                <Button variant="secondary">
                  <Plus className="size-4" aria-hidden />
                  {t("selector.createVisualization")}
                </Button>
              </IntentLink>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="p-0">
        <CardTitle>{t("ui.title")}</CardTitle>
      </div>
      <Card className="shadow-none">
        <CardContent className="space-y-6">
          <div>
            <Select value={selectedVisualization.id} onValueChange={setSelectedVisualizationId}>
              <SelectTrigger className="h-auto w-fit border-none p-0 text-base font-semibold shadow-none hover:bg-transparent focus:ring-0">
                <span className="text-base font-semibold">{selectedVisualization.name}</span>
              </SelectTrigger>
              <SelectContent>
                {visualizations.map((visualization) => (
                  <SelectItem key={visualization.id} value={visualization.id}>
                    <div className="flex flex-col">
                      <span className="font-medium">{visualization.name}</span>
                      {visualization.description && (
                        <span className="text-muted-foreground text-xs">
                          {visualization.description.length > 60
                            ? `${visualization.description.substring(0, 60)}...`
                            : visualization.description}
                        </span>
                      )}
                      <span className="text-muted-foreground text-xs capitalize">
                        {t(`charts.types.${visualization.chartType}`, visualization.chartType)}
                      </span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="mt-6 flex flex-col">
            {selectedVisualization.preview ? (
              <ExperimentVisualizationRenderer
                visualization={selectedVisualization.preview}
                experimentId={experimentId}
                showTitle={false}
                showDescription={false}
              />
            ) : (
              <SelectedChart
                experimentId={experimentId}
                visualizationId={selectedVisualization.id}
              />
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function SelectedChart({
  experimentId,
  visualizationId,
}: {
  experimentId: string;
  visualizationId: string;
}) {
  const { data, isLoading } = useExperimentVisualization(visualizationId, experimentId);
  const { t } = useTranslation("experimentVisualizations");
  if (isLoading) return <Skeleton className="h-[250px]" />;
  if (!data) return <p role="alert">{t("errors.failedToLoadData")}</p>;
  return (
    <ExperimentVisualizationRenderer
      visualization={data}
      experimentId={experimentId}
      showTitle={false}
      showDescription={false}
    />
  );
}
