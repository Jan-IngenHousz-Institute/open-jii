"use client";

import { SettingsCard } from "@/components/shared/settings-card";
import { ArrowLeft, Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useLocale } from "~/hooks/useLocale";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  ChartFigureRegistration,
  useChartFigureRegistration,
} from "@repo/ui/components/charts/figure-export-context";

import { useExperimentVisualization } from "../../hooks/experiment/useExperimentVisualization/useExperimentVisualization";
import ExperimentVisualizationRenderer from "./experiment-visualization-renderer";
import { ExportFigureDialog } from "./workspace/layout/export-figure-dialog";

interface Props {
  experimentId: string;
  visualizationId: string;
}

export default function ExperimentVisualizationReadOnly({ experimentId, visualizationId }: Props) {
  const { t } = useTranslation("experimentVisualizations");
  const router = useRouter();
  const locale = useLocale();
  const { figureSource, registerFigure } = useChartFigureRegistration();
  const [isExportOpen, setIsExportOpen] = useState(false);
  const exportTrigger = useRef<HTMLButtonElement>(null);

  const {
    data: visualizationResponse,
    isLoading,
    error,
  } = useExperimentVisualization(visualizationId, experimentId);
  const visualization = visualizationResponse;

  const handleBack = () => {
    router.push(`/${locale}/platform/experiments-archive/${experimentId}`);
  };

  if (isLoading) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <div className="text-muted-foreground">{t("ui.messages.loading")}</div>
      </div>
    );
  }

  if (error || !visualization) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center gap-4">
        <div className="text-destructive">{t("ui.messages.failedToLoad")}</div>
        <Button onClick={handleBack} variant="outline">
          <ArrowLeft className="mr-2 h-4 w-4" />
          {t("ui.actions.back")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        title={visualization.name}
        description={visualization.description}
        action={
          <Button
            ref={exportTrigger}
            variant="outline"
            size="sm"
            disabled={!figureSource}
            onClick={() => setIsExportOpen(true)}
          >
            <Download className="h-4 w-4" />
            {t("workspace.exportFigure.title")}
          </Button>
        }
      >
        <ChartFigureRegistration.Provider value={registerFigure}>
          <ExperimentVisualizationRenderer
            experimentId={experimentId}
            visualization={visualization}
            showTitle={false}
            showDescription={false}
          />
        </ChartFigureRegistration.Provider>
      </SettingsCard>
      {isExportOpen && (
        <ExportFigureDialog
          source={figureSource}
          name={visualization.name}
          chartPath={`/${locale}/platform/experiments-archive/${experimentId}/analysis/visualizations/${visualizationId}`}
          onClose={() => setIsExportOpen(false)}
          restoreFocus={() => exportTrigger.current?.focus()}
        />
      )}
    </div>
  );
}
